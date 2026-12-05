import {prepareAudio, playEngine} from "./vehicle.js";
import {parkedVehicle, inspectVehicle, tripVehicle} from "./vehicle-view.js";

const byId = id => document.getElementById(id);
const categories = {economy: "Эконом", comfort: "Комфорт", crossover: "Кроссовер"};
const statuses = {
  available: "Свободен", maintenance: "На обслуживании", reserved: "Забронирован",
  active: "В поездке", finished: "Завершена", cancelled: "Отменена", expired: "Бронь истекла"
};
const money = new Intl.NumberFormat("ru-RU", {style: "currency", currency: "RUB", maximumFractionDigits: 2});
const date = new Intl.DateTimeFormat("ru-RU", {dateStyle: "short", timeStyle: "short"});
let token = sessionStorage.getItem("park-session");
let user = null;
let vehicles = [];
let revision = 0;
const login = byId("login");
const loginForm = byId("login-form");
const vehicleDialog = byId("vehicle-dialog");
const tripDialog = byId("trip-dialog");
let pendingVehicle = null;
let endTripScene = () => {};

byId("close-vehicle").addEventListener("click", () => vehicleDialog.close());
byId("close-trip").addEventListener("click", () => tripDialog.close());
tripDialog.addEventListener("close", () => endTripScene());

function el(tag, name, text) {
  const node = document.createElement(tag);
  if (name) node.className = name;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function api(path, method = "GET", data) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (data !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch("/api" + path, {method, headers, body: JSON.stringify(data)});
  if (response.status === 204) return;
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(typeof body.detail === "string" ? body.detail : "Ошибка запроса.");
    error.status = response.status;
    throw error;
  }
  return body;
}

function show(text, error = false, target = byId("notice")) {
  const notice = target;
  notice.textContent = text;
  notice.hidden = !text;
  notice.classList.toggle("error", error);
}

function button(label, handler, outline = false) {
  const node = el("button", outline ? "outline" : "", label);
  node.type = "button";
  node.addEventListener("click", async () => {
    node.disabled = true;
    try {
      await handler();
    } catch (error) {
      if (error.status === 401) {
        clearAccount();
        if (vehicleDialog.open) vehicleDialog.close();
        await refresh();
        openLogin();
      }
      const target = vehicleDialog.open ? byId("vehicle-error") : byId("notice");
      show(error.message, true, target);
    } finally {
      node.disabled = false;
    }
  });
  return node;
}

function pill(status) {
  const node = el("span", "pill", statuses[status]);
  node.dataset.state = status;
  return node;
}

function clearAccount() {
  token = null;
  user = null;
  sessionStorage.removeItem("park-session");
}

function page() {
  const hash = location.hash.slice(1);
  if (hash === "history" && user?.role === "driver") return hash;
  if (hash === "fleet" && user?.role === "operator") return hash;
  return "catalog";
}

function layout(which) {
  byId("person").textContent = user ? user.name : "";
  byId("account").textContent = user ? "Выйти" : "Войти";
  byId("history-link").hidden = user?.role !== "driver";
  byId("fleet-link").hidden = user?.role !== "operator";
  byId("hero").hidden = which !== "catalog";
  for (const name of ["catalog", "history", "fleet"]) {
    byId(name).hidden = which !== name;
    if (which === name) byId(name + "-link").setAttribute("aria-current", "page");
    else byId(name + "-link").removeAttribute("aria-current");
  }
}

function openVehicle(car) {
  const model = inspectVehicle(car.model);
  const rotate = el("span", "model-hint", "Потяните, чтобы повернуть");
  rotate.id = "model-hint";
  model.setAttribute("aria-describedby", "model-hint");
  byId("vehicle-art").replaceChildren(model, rotate);
  byId("vehicle-labels").replaceChildren(el("span", "category", categories[car.category]), pill(car.status));
  byId("vehicle-title").textContent = car.model;
  const facts = byId("vehicle-facts");
  facts.replaceChildren();
  for (const [label, value] of [
    ["Расположение", car.location], ["Госномер", car.plate],
    ["Тариф", money.format(car.rate / 100) + "/мин"]
  ]) {
    const item = el("div", "fact");
    item.append(el("dt", "", label), el("dd", "", value));
    facts.append(item);
  }

  const available = car.status === "available" && user?.role !== "operator";
  const reserve = button(user ? "Забронировать" : "Войти для брони", async () => {
    if (!user) {
      pendingVehicle = car.id;
      vehicleDialog.close();
      return openLogin();
    }
    const errorBox = byId("vehicle-error");
    show("", false, errorBox);
    try {
      await api("/rentals", "POST", {vehicle_id: car.id});
    } catch (error) {
      if (error.status === 409) {
        await refresh();
        const latest = vehicles.find(item => item.id === car.id);
        if (vehicleDialog.open && latest) openVehicle(latest);
      }
      throw error;
    }
    vehicleDialog.close();
    navigate("history", "Бронь создана на 15 минут.");
  });
  reserve.disabled = !available;
  if (!available) reserve.textContent = car.status === "available" ? "Доступно водителю" : "Недоступен";
  const errorBox = el("p", "error");
  errorBox.id = "vehicle-error";
  errorBox.hidden = true;
  errorBox.setAttribute("role", "alert");
  byId("vehicle-action").replaceChildren(reserve, el("small", "muted", "Бронь действует 15 минут"), errorBox);
  if (!vehicleDialog.open) vehicleDialog.showModal();
}

function renderCatalog() {
  const category = byId("category").value;
  const available = byId("available").checked;
  const list = vehicles.filter(car => (!category || car.category === category) && (!available || car.status === "available"));
  byId("count").textContent = "Показано " + list.length + " из " + vehicles.length;
  const cards = byId("cards");
  cards.replaceChildren();
  if (!list.length) cards.append(el("p", "empty", "По выбранным условиям машин нет."));
  for (const car of list) {
    const card = el("article", "card"), top = el("div", "card-top"), bottom = el("div", "card-bottom");
    top.append(el("span", "category", categories[car.category]), pill(car.status));
    const art = button("", () => openVehicle(car));
    art.className = "vehicle-art card-art";
    art.setAttribute("aria-label", "Открыть карточку " + car.model);
    art.append(parkedVehicle());
    const details = button("Подробнее", () => openVehicle(car), true);
    details.setAttribute("aria-label", "Подробнее: " + car.model);
    const rate = el("div", "card-rate");
    rate.append(el("strong", "", money.format(car.rate / 100)), el("span", "", "/ мин"));
    bottom.append(rate, details);
    card.append(top, art, el("h3", "", car.model), el("p", "muted", car.location + " · " + car.plate), bottom);
    cards.append(card);
  }
}

function showTripScene(rental, action, result, audio) {
  const starting = action === "start";
  const scene = byId("trip-art");
  scene.dataset.action = action;
  const stopScene = tripVehicle(scene, action);
  byId("trip-model").textContent = rental.model;
  byId("trip-title").textContent = starting ? "Двигатель запущен" : "Двигатель заглушен";
  byId("trip-caption").textContent = starting
    ? "Поездка началась"
    : "Поездка завершена · " + result.minutes + " мин · " + money.format(result.total / 100);
  if (tripDialog.open) tripDialog.close();
  tripDialog.showModal();
  const stopSound = playEngine(audio, starting);
  const dismiss = setTimeout(() => tripDialog.close(), 2300);
  endTripScene = () => {
    clearTimeout(dismiss);
    stopScene();
    stopSound();
  };
}

function renderHistory(items) {
  const list = byId("rentals");
  list.replaceChildren();
  if (!items.length) list.append(el("p", "empty", "Поездок пока нет. Выберите машину в каталоге."));
  for (const rental of items) {
    const row = el("article", "record"), info = el("div"), actions = el("div", "actions");
    info.append(el("h3", "", rental.model + " · " + rental.plate), pill(rental.status));
    const descriptions = {
      reserved: "Бронь до " + date.format(rental.expires_at * 1000),
      active: rental.started_at && "Начало: " + date.format(rental.started_at * 1000),
      finished: rental.minutes + " мин · " + money.format(rental.total / 100),
      cancelled: "Бронь отменена",
      expired: "Время бронирования закончилось"
    };
    info.append(el("p", "muted", descriptions[rental.status]));
    const move = (action, label, confirmation, outline) => button(label, async () => {
      const motorAction = action === "start" || action === "finish";
      const audio = motorAction ? prepareAudio() : undefined;
      let result;
      try {
        result = await api("/rentals/" + rental.id + "/" + action, "POST");
      } catch (error) {
        if (error.status === 409) await refresh();
        throw error;
      }
      if (motorAction) showTripScene(rental, action, result, await audio);
      await refresh();
      show(confirmation);
    }, outline);
    if (rental.status === "reserved") {
      actions.append(move("start", "Начать поездку", "Поездка началась."),
        move("cancel", "Отменить бронь", "Бронь отменена.", true));
    }
    if (rental.status === "active") actions.append(move("finish", "Завершить поездку", "Поездка завершена. Итоговая стоимость указана в истории."));
    row.append(info, actions);
    list.append(row);
  }
}

function renderFleet() {
  const list = byId("fleet-list");
  list.replaceChildren();
  for (const car of vehicles) {
    const row = el("article", "record"), info = el("div");
    info.append(el("h3", "", car.model + " · " + car.plate), pill(car.status),
      el("p", "muted", car.location + " · " + money.format(car.rate / 100) + "/мин"));
    const action = button(car.maintenance ? "Вернуть в каталог" : "На обслуживание", async () => {
      await api("/fleet/" + car.id, "PATCH", {maintenance: !car.maintenance});
      await refresh();
      show("Статус автомобиля изменен.");
    }, true);
    action.disabled = ["reserved", "active"].includes(car.status);
    row.append(info, action);
    list.append(row);
  }
}

async function refresh() {
  const ticket = ++revision;
  const which = page();
  layout(which);
  try {
    const data = await api(which === "history" ? "/rentals" : "/vehicles");
    if (ticket !== revision) return;
    if (which === "history") return renderHistory(data);
    vehicles = data;
    if (which === "fleet") renderFleet();
    else renderCatalog();
  } catch (error) {
    if (ticket !== revision) return;
    if (error.status === 401) {
      clearAccount();
      await refresh();
      openLogin();
    } else {
      byId(which === "fleet" ? "fleet-list" : which === "history" ? "rentals" : "cards").replaceChildren();
    }
    show(error.message, true);
  }
}

async function navigate(hash, message) {
  history.pushState(null, "", "#" + hash);
  show(message);
  window.scrollTo({top: 0});
  await refresh();
}

function openLogin() {
  byId("login-error").hidden = true;
  if (!login.open) login.showModal();
}

byId("account").addEventListener("click", async () => {
  if (!user) return openLogin();
  try {
    await api("/sessions/current", "DELETE");
  } catch (error) {
    if (error.status !== 401) show("Сервер не подтвердил выход. Локальная сессия закрыта.", true);
  }
  clearAccount();
  history.replaceState(null, "", "#catalog");
  await refresh();
});

byId("close-login").addEventListener("click", () => login.close());
login.addEventListener("close", () => { if (!user) pendingVehicle = null; });
for (const demo of document.querySelectorAll("[data-demo]")) {
  demo.addEventListener("click", () => {
    loginForm.elements.email.value = demo.dataset.demo + "@demo.local";
    loginForm.elements.password.value = "DemoDrive26!";
  });
}

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const submit = loginForm.querySelector("[type=submit]");
  submit.disabled = true;
  try {
    const result = await api("/sessions", "POST", Object.fromEntries(new FormData(loginForm)));
    token = result.token;
    user = result.user;
    sessionStorage.setItem("park-session", token);
    loginForm.reset();
    login.close();
    const selected = pendingVehicle;
    pendingVehicle = null;
    await navigate(user.role === "operator" ? "fleet" : "catalog", "Вы вошли в систему.");
    const car = vehicles.find(item => item.id === selected);
    if (car && user?.role === "driver") openVehicle(car);
  } catch (error) {
    const message = byId("login-error");
    message.hidden = false;
    message.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

const newCar = byId("new-car");
byId("add-toggle").addEventListener("click", () => { newCar.hidden = !newCar.hidden; });
newCar.addEventListener("submit", async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(newCar));
  const submit = newCar.querySelector("[type=submit]");
  submit.disabled = true;
  try {
    const {rubles, ...vehicle} = data;
    await api("/fleet", "POST", {...vehicle, rate: Math.round(Number(rubles) * 100)});
    newCar.reset();
    newCar.hidden = true;
    await refresh();
    show("Автомобиль добавлен.");
  } catch (error) {
    show(error.message, true);
  } finally {
    submit.disabled = false;
  }
});

window.addEventListener("hashchange", () => { show(""); refresh(); });
window.addEventListener("popstate", () => { show(""); refresh(); });
byId("category").addEventListener("change", renderCatalog);
byId("available").addEventListener("change", renderCatalog);
if (token) {
  try {
    user = await api("/me");
  } catch (error) {
    clearAccount();
    if (error.status !== 401) show(error.message, true);
  }
}
await refresh();
setInterval(() => { if (!document.hidden && page() === "history") refresh(); }, 15000);
