import hashlib
import hmac
import secrets


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 600_000)
    return salt + ":" + digest.hex()


def matches(password, stored):
    return hmac.compare_digest(password_hash(password, stored.split(":")[0]), stored)


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def seed(database):
    with database.connect(write=True) as db:
        if db.execute("SELECT 1 FROM users LIMIT 1").fetchone():
            return
        for email, name, role in (
            ("driver@demo.local", "Анна", "driver"),
            ("driver2@demo.local", "Илья", "driver"),
            ("operator@demo.local", "Мария", "operator"),
        ):
            db.execute("INSERT INTO users(email,name,password,role) VALUES(?,?,?,?)",
                       (email, name, password_hash("DemoDrive26!"), role))
        db.executemany(
            "INSERT INTO vehicles(model,plate,category,location,rate,maintenance) VALUES(?,?,?,?,?,?)",
            [
                ("Kia Rio", "А247МС 77", "economy", "м. Юго-Западная", 950, 0),
                ("Geely Coolray", "К530ТР 77", "crossover", "м. Проспект Вернадского", 1350, 0),
                ("Škoda Rapid", "В682ОС 77", "comfort", "м. Университет", 1150, 0),
                ("Hyundai Solaris", "М195КЕ 77", "economy", "м. Тропарёво", 890, 0),
                ("Haval Jolion", "С804УА 77", "crossover", "м. Раменки", 1490, 1),
                ("Volkswagen Polo", "Р316ТМ 77", "comfort", "м. Озёрная", 1090, 0),
            ],
        )
