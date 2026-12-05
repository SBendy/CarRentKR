from dataclasses import dataclass

BOOKING_SECONDS = 15 * 60


@dataclass
class RuleError(Exception):
    status: int
    message: str


def expire(db, now):
    db.execute(
        "UPDATE rentals SET status='expired', closed_at=expires_at "
        "WHERE status='reserved' AND expires_at<=?", (now,)
    )


def reserve(database, user_id, vehicle_id, clock):
    with database.connect(write=True) as db:
        now = clock()
        expire(db, now)
        car = db.execute("SELECT * FROM vehicles WHERE id=?", (vehicle_id,)).fetchone()
        if car is None:
            raise RuleError(404, "Автомобиль не найден.")
        if car["maintenance"] or db.execute(
            "SELECT 1 FROM rentals WHERE vehicle_id=? AND status IN ('reserved','active')", (vehicle_id,)
        ).fetchone():
            raise RuleError(409, "Автомобиль уже занят или на обслуживании.")
        if db.execute(
            "SELECT 1 FROM rentals WHERE user_id=? AND status IN ('reserved','active')", (user_id,)
        ).fetchone():
            raise RuleError(409, "У вас уже есть бронь или поездка.")
        cursor = db.execute(
            "INSERT INTO rentals(user_id,vehicle_id,status,rate,reserved_at,expires_at) "
            "VALUES(?,?,'reserved',?,?,?)",
            (user_id, vehicle_id, car["rate"], now, now + BOOKING_SECONDS),
        )
        return dict(db.execute("SELECT * FROM rentals WHERE id=?", (cursor.lastrowid,)).fetchone())


def fare(seconds, rate):
    minutes = max(1, (seconds + 59) // 60)
    return minutes, minutes * rate


def transition(database, user_id, rental_id, action, clock):
    with database.connect(write=True) as db:
        now = clock()
        rental = db.execute("SELECT * FROM rentals WHERE id=? AND user_id=?", (rental_id, user_id)).fetchone()
        if rental is None:
            raise RuleError(404, "Запись аренды не найдена.")
        expected, target = {
            "start": ("reserved", "active"),
            "cancel": ("reserved", "cancelled"),
            "finish": ("active", "finished"),
        }[action]
        if rental["status"] == target:
            return dict(rental)
        if rental["status"] != expected or (expected == "reserved" and now >= rental["expires_at"]):
            raise RuleError(409, "Действие недоступно для текущего состояния аренды.")
        # A local clock correction must not backdate the rental's state change.
        now = max(now, rental["reserved_at"])
        if action == "start":
            db.execute("UPDATE rentals SET status='active', started_at=? WHERE id=?", (now, rental_id))
        elif action == "cancel":
            db.execute("UPDATE rentals SET status='cancelled', closed_at=? WHERE id=?", (now, rental_id))
        else:
            now = max(now, rental["started_at"])
            minutes, total = fare(now - rental["started_at"], rental["rate"])
            db.execute("UPDATE rentals SET status='finished',closed_at=?,minutes=?,total=? WHERE id=?",
                       (now, minutes, total, rental_id))
        return dict(db.execute("SELECT * FROM rentals WHERE id=?", (rental_id,)).fetchone())
