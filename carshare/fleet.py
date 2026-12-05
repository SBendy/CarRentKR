from .rentals import RuleError, expire


def catalog(database, now):
    with database.connect() as db:
        rows = db.execute("""
            SELECT v.*, CASE
              WHEN v.maintenance=1 THEN 'maintenance'
              WHEN r.status='reserved' THEN 'reserved'
              WHEN r.status='active' THEN 'active'
              ELSE 'available'
            END AS status
            FROM vehicles v LEFT JOIN rentals r ON v.id=r.vehicle_id
              AND (r.status='active' OR (r.status='reserved' AND r.expires_at>?))
            ORDER BY v.id
        """, (now,)).fetchall()
        return [dict(row) for row in rows]


def add_vehicle(database, data):
    with database.connect(write=True) as db:
        plate_key = data.plate.replace(" ", "")
        if db.execute(
            "SELECT 1 FROM vehicles WHERE replace(plate, ' ', '')=?", (plate_key,)
        ).fetchone():
            raise RuleError(409, "Этот регистрационный номер уже используется.")
        cursor = db.execute("INSERT INTO vehicles(model,plate,category,location,rate) VALUES(?,?,?,?,?)",
                            (data.model, data.plate, data.category, data.location, data.rate))
        return dict(db.execute("SELECT *, 'available' AS status FROM vehicles WHERE id=?",
                               (cursor.lastrowid,)).fetchone())


def set_maintenance(database, vehicle_id, maintenance, clock):
    with database.connect(write=True) as db:
        expire(db, clock())
        if not db.execute("SELECT 1 FROM vehicles WHERE id=?", (vehicle_id,)).fetchone():
            raise RuleError(404, "Автомобиль не найден.")
        if maintenance and db.execute(
            "SELECT 1 FROM rentals WHERE vehicle_id=? AND status IN ('reserved','active')", (vehicle_id,)
        ).fetchone():
            raise RuleError(409, "Нельзя отправить занятую машину на обслуживание.")
        db.execute("UPDATE vehicles SET maintenance=? WHERE id=?", (maintenance, vehicle_id))
