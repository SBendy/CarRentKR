import json
import sqlite3
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier

from fastapi.testclient import TestClient

from carshare.app import create_app
from carshare.rentals import fare


class PrototypeTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / "test.sqlite3"
        self.now = 1800000000
        self.client = self.enterContext(TestClient(create_app(self.path, lambda: self.now)))
        self.driver = self.login("driver")
        self.other = self.login("driver2")
        self.operator = self.login("operator")

    def login(self, name):
        response = self.client.post("/api/sessions", json={"email": name + "@demo.local", "password": "DemoDrive26!"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("password", response.json()["user"])
        return {"Authorization": "Bearer " + response.json()["token"]}

    def book(self, user=None, car=1):
        return self.client.post("/api/rentals", headers=user or self.driver, json={"vehicle_id": car})

    def action(self, rental, action, user=None):
        return self.client.post(f"/api/rentals/{rental}/{action}", headers=user or self.driver)

    def test_authentication_and_access(self):
        self.assertEqual(self.client.get("/api/rentals").status_code, 401)
        self.assertEqual(self.client.post("/api/sessions", json={"email": "driver@demo.local",
                                                               "password": "wrong"}).status_code, 401)
        self.assertEqual(self.client.get("/api/rentals", headers=self.operator).status_code, 403)
        self.assertEqual(self.client.patch("/api/fleet/1", headers=self.driver,
                                           json={"maintenance": True}).status_code, 403)
        self.assertEqual(self.client.delete("/api/sessions/current", headers=self.driver).status_code, 204)
        self.assertEqual(self.client.get("/api/me", headers=self.driver).status_code, 401)
        self.now += 8 * 3600
        self.assertEqual(self.client.get("/api/me", headers=self.other).status_code, 401)

    def test_catalog_health_contract_and_validation(self):
        self.assertEqual(self.client.get("/api/health").json(), {"status": "ok"})
        self.assertIn("Автомобили", self.client.get("/").text)
        documentation = self.client.get("/docs")
        self.assertEqual(documentation.status_code, 200)
        for filename in ("swagger-ui.css", "swagger-ui-bundle.js"):
            route = "/assets/swagger/" + filename
            self.assertIn(route, documentation.text)
            self.assertEqual(self.client.get(route).status_code, 200)
        self.assertNotIn("https://", documentation.text)
        contract = self.client.get("/openapi.json").json()
        self.assertIn("/api/rentals/{rental_id}/{action}", contract["paths"])
        snapshot = Path(__file__).resolve().parents[1] / "docs" / "openapi.json"
        self.assertEqual(contract, json.loads(snapshot.read_text(encoding="utf-8-sig")))
        cars = self.client.get("/api/vehicles").json()
        self.assertEqual(len(cars), 6)
        self.assertEqual([car["status"] for car in cars].count("available"), 5)
        for invalid in (0, True, "1", 1.0):
            self.assertEqual(self.book(car=invalid).status_code, 422)
        self.assertEqual(self.book(car=9999).status_code, 404)
        self.assertEqual(self.book(car=5).status_code, 409)

    def test_lifecycle_and_retry_preserve_cost(self):
        self.assertEqual([fare(n, 950) for n in (0, 60, 61)], [(1, 950), (1, 950), (2, 1900)])
        result = self.book()
        self.assertEqual(result.status_code, 201)
        record = result.json()
        self.assertEqual(record["status"], "reserved")
        self.assertEqual(record["expires_at"] - record["reserved_at"], 900)
        self.assertEqual(self.book(car=2).status_code, 409)
        self.assertEqual(self.action(record["id"], "finish").status_code, 409)
        self.assertEqual(self.action(record["id"], "start").json()["status"], "active")
        self.now += 61
        result = self.action(record["id"], "finish").json()
        self.assertEqual((result["minutes"], result["total"]), (2, 1900))
        self.now += 100
        self.assertEqual(self.action(record["id"], "finish").json(), result)
        self.assertEqual(self.client.get("/api/vehicles").json()[0]["status"], "available")

    def test_cancel_and_expire_at_exact_boundary(self):
        rental = self.book().json()["id"]
        self.assertEqual(self.action(rental, "cancel").json()["status"], "cancelled")
        rental = self.book().json()["id"]
        self.now += 899
        self.assertEqual(self.book(self.other).status_code, 409)
        self.now += 1
        self.assertEqual(self.client.get("/api/vehicles").json()[0]["status"], "available")
        self.assertEqual(self.action(rental, "start").status_code, 409)
        self.assertEqual(self.book(self.other).status_code, 201)
        self.assertEqual(self.client.get("/api/rentals", headers=self.driver).json()[0]["status"], "expired")

    def test_clock_correction_does_not_break_start_cancel_or_finish(self):
        for action in ("cancel", "start"):
            rental = self.book().json()
            self.now -= 90
            moved = self.action(rental["id"], action)
            self.assertEqual(moved.status_code, 200)
            field = "closed_at" if action == "cancel" else "started_at"
            self.assertEqual(moved.json()[field], rental["reserved_at"])
        finished = self.action(rental["id"], "finish")
        self.assertEqual(finished.status_code, 200)
        self.assertEqual(finished.json()["closed_at"], rental["reserved_at"])
        self.assertEqual(finished.json()["total"], rental["rate"])

    def test_booking_and_maintenance_cannot_claim_same_car(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            for _ in range(10):
                barrier = Barrier(2, timeout=5)

                def reserve():
                    barrier.wait()
                    return self.book()

                def maintenance():
                    barrier.wait()
                    return self.client.patch("/api/fleet/1", headers=self.operator, json={"maintenance": True})

                booking = pool.submit(reserve)
                servicing = pool.submit(maintenance)
                result = booking.result()
                status = (result.status_code, servicing.result().status_code)
                self.assertIn(status, {(201, 409), (409, 204)})
                if status[0] == 201:
                    self.assertEqual(self.action(result.json()["id"], "cancel").status_code, 200)
                else:
                    back = self.client.patch("/api/fleet/1", headers=self.operator, json={"maintenance": False})
                    self.assertEqual(back.status_code, 204)

    def test_same_driver_cannot_book_two_different_cars_at_once(self):
        barrier = Barrier(2, timeout=5)

        def reserve(car):
            barrier.wait()
            return self.book(car=car)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(reserve, (1, 2)))
        self.assertEqual(sorted(r.status_code for r in results), [201, 409])
        self.assertEqual(len(self.client.get("/api/rentals", headers=self.driver).json()), 1)

    def test_owner_isolation_and_persistence(self):
        rental = self.book().json()["id"]
        self.assertEqual(self.action(rental, "start", self.other).status_code, 404)
        self.assertEqual(self.client.get("/api/rentals", headers=self.other).json(), [])
        with TestClient(create_app(self.path, lambda: self.now)) as restarted:
            response = restarted.get("/api/rentals", headers=self.driver)
            self.assertEqual(response.json()[0]["id"], rental)
            self.assertEqual(restarted.get("/api/vehicles").json()[0]["status"], "reserved")

    def test_fleet_rules(self):
        car = {"model": "Test Auto", "plate": "в 243 ме 77", "category": "economy",
               "location": "Москва", "rate": 1010}
        response = self.client.post("/api/fleet", json=car, headers=self.operator)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["plate"], "В 243 МЕ 77")
        self.assertEqual(self.client.post("/api/fleet", json=car, headers=self.operator).status_code, 409)
        for plate, status in (("В243МЕ77", 409), ("а 247 мс 77", 409), ("ß" * 10, 422)):
            with self.subTest(plate=plate):
                duplicate = self.client.post("/api/fleet", json={**car, "plate": plate}, headers=self.operator)
                self.assertEqual(duplicate.status_code, status)
        car_id = response.json()["id"]
        self.assertEqual(self.client.patch(f"/api/fleet/{car_id}", headers=self.operator,
                                           json={"maintenance": True}).status_code, 204)
        self.assertEqual(self.book(car=car_id).status_code, 409)
        self.assertEqual(self.client.patch(f"/api/fleet/{car_id}", headers=self.operator,
                                           json={"maintenance": False}).status_code, 204)
        self.assertEqual(self.book(car=car_id).status_code, 201)
        self.assertEqual(self.client.patch(f"/api/fleet/{car_id}", headers=self.operator,
                                           json={"maintenance": True}).status_code, 409)

    def test_concurrent_reservations_in_20_trials(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            for _ in range(20):
                barrier = Barrier(2, timeout=5)

                def reserve(user):
                    barrier.wait()
                    return user, self.book(user)

                results = list(pool.map(reserve, (self.driver, self.other)))
                self.assertEqual(sorted(r.status_code for _, r in results), [201, 409])
                owner, accepted = next((u, r) for u, r in results if r.status_code == 201)
                self.assertEqual(self.action(accepted.json()["id"], "cancel", owner).status_code, 200)

    def test_unique_indexes_at_storage_boundary(self):
        self.assertEqual(self.book().status_code, 201)
        with closing(sqlite3.connect(self.path)) as connection, connection:
            sql = ("INSERT INTO rentals(user_id,vehicle_id,status,rate,reserved_at,expires_at) "
                   "VALUES(?,?,'reserved',950,?,?)")
            for driver, car in [(2, 1), (1, 2)]:
                with self.assertRaises(sqlite3.IntegrityError):
                    connection.execute(sql, (driver, car, self.now, self.now + 900))

    def test_catalog_under_parallel_reads(self):
        with closing(sqlite3.connect(self.path)) as connection, connection:
            connection.executemany(
                "INSERT INTO vehicles(model,plate,category,location,rate) VALUES(?,?,'economy','Москва',950)",
                [("Демо", f"LOAD-{n}") for n in range(94)],
            )
        def visit(_):
            start = time.perf_counter()
            result = self.client.get("/api/vehicles")
            elapsed_ms = (time.perf_counter() - start) * 1000
            self.assertEqual(result.status_code, 200)
            self.assertEqual(len(result.json()), 100)
            return elapsed_ms
        with ThreadPoolExecutor(max_workers=10) as pool:
            times = sorted(pool.map(visit, range(100)))
        print(f"CATALOG count=100 requests=100 concurrency=10 p95_ms={times[94]:.1f}", flush=True)
        self.assertLess(times[94], 500)


if __name__ == "__main__":
    unittest.main()

