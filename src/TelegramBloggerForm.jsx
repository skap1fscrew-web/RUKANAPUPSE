import { useEffect, useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { invokeFunction } from "./lib/timewebClient";
import "./TelegramBloggerForm.css";

const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone:"Europe/Moscow" }).format(new Date());
const rub = new Intl.NumberFormat("ru-RU", { style:"currency", currency:"RUB", minimumFractionDigits:0 });
const displayDay = day => day.split("-").reverse().join(".");
const number = value => Number(String(value ?? "").replace(/\s/g,"").replace(",",".")) || 0;
const productLabel = product => [product.code,product.name].filter(Boolean).join(" · ");
const words = text => String(text).toLocaleLowerCase("ru-RU").replaceAll("ё","е").match(/[\p{L}\p{N}]+/gu) || [];
const formats = ["","инста пост","инста сторис","рилс","тг пост","тикток"];
const reviews = ["не оставила отзыв","отзыв прошёл","отзыв не прошёл"];
const initial = () => ({
  productId:"", costProductId:"", date:today(), bloggerId:"", format:"", link:"",
  integ:"", delivery:"", prod:null, buyoutOn:false, buyoutSum:"", reviewOn:false,
  reviewStatus:reviews[0], note:"", newBlogger:{ name:"", inst:"", tg:"", tiktok:"", price:"", rating:"", image:"" },
});

function ProductPicker({ products, value, onSelect }) {
  const id = useId();
  const input = useRef(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const parts = words(query);
  const results = products.filter(product => {
    const text = words(productLabel(product)).join(" ");
    return parts.every(part => text.includes(part));
  }).slice(0, 12);
  const expanded = open && results.length > 0;
  const choose = product => {
    setQuery(productLabel(product));
    onSelect(product.id);
    input.current.setCustomValidity("");
    setOpen(false);
    setActive(-1);
  };
  const clear = () => {
    setQuery("");
    onSelect("");
    input.current.setCustomValidity("");
    setOpen(true);
    setActive(-1);
    input.current.focus();
  };
  const onBlur = event => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    const exact = !value && products.find(product => product.code === query.trim());
    if (exact) choose(exact);
    else { setOpen(false); setActive(-1); }
  };
  const handleKey = event => {
    if (event.key === "Escape") { setOpen(false); setActive(-1); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setOpen(true);
      setActive(index => index < 0 && direction < 0 ? results.length - 1 : Math.max(0, Math.min(results.length - 1, index + direction)));
    }
    if (event.key === "Enter" && expanded) {
      event.preventDefault();
      choose(results[Math.max(0, active)]);
    }
  };
  return <div className="tb-field tb-product" onBlur={onBlur}>
    <label htmlFor={id}>Товар</label>
    <div className="tb-search">
      <Search size={16} aria-hidden="true" />
      <input id={id} ref={input} value={query} required placeholder="Код или название" autoComplete="off"
        role="combobox" aria-controls={id + "-results"} aria-expanded={expanded} aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? id + "-" + active : undefined}
        onFocus={() => { if (value) input.current.select(); setOpen(true); }}
        onKeyDown={handleKey} onChange={event => {
          setQuery(event.target.value);
          onSelect("");
          input.current.setCustomValidity("");
          setActive(-1);
          setOpen(true);
        }} />
      {query && <button className="tb-clear" type="button" aria-label="Очистить товар" onClick={clear}><X size={15} /></button>}
    </div>
    <ul className="tb-results" id={id + "-results"} role="listbox" aria-label="Найденные товары" hidden={!expanded}>
      {results.map((product,index) => <li id={id + "-" + index} key={product.id} role="option"
        aria-selected={value === product.id} data-active={index === active}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(product)}>
        {product.code && <strong>{product.code}</strong>} <span>{product.name}</span>
      </li>)}
    </ul>
    {open && !results.length && <small role="status">Товар не найден</small>}
    {query && !value && !open && <small>Выбери товар из результатов поиска</small>}
  </div>;
}

export default function TelegramBloggerForm() {
  const [form,setForm] = useState(initial);
  const [catalog,setCatalog] = useState(null);
  const [cost,setCost] = useState(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState(null);
  const [newMode,setNewMode] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const initData = useRef("");
  const saving = useRef(false);
  const bot = new URLSearchParams(window.location.search).get("bot");
  const set = (key,value) => setForm(previous => ({...previous,[key]:value}));
  const selectProduct = productId => setForm(previous => {
    if (!productId || productId === previous.costProductId) return {...previous,productId};
    return {...previous,productId,costProductId:productId,prod:null};
  });
  const api = async (body, signal) => {
    const response = await invokeFunction("tg-blogger", {
      method:"POST", headers:{"Content-Type":"application/json"}, signal,
      body:JSON.stringify({...body,bot,initData:initData.current}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Ошибка сервиса");
    return data;
  };
  const load = async () => {
    setError("");
    try {
      if (!window.Telegram?.WebApp) await new Promise((resolve,reject) => {
        const script = document.createElement("script");
        script.src = "https://telegram.org/js/telegram-web-app.js";
        script.onload = resolve;
        script.onerror = () => reject(new Error("Не удалось загрузить Telegram. Откройте форму заново"));
        document.head.appendChild(script);
      });
      const telegram = window.Telegram?.WebApp;
      if (!telegram?.initData) throw new Error("Откройте эту форму кнопкой «Новая интеграция» в Telegram");
      initData.current = telegram.initData;
      telegram.ready();
      telegram.expand();
      setCatalog(await api({action:"bootstrap"}));
    } catch (problem) { setError(problem.message); }
  };
  useEffect(() => { void load(); },[]);
  useEffect(() => {
    if (!form.productId) { setCost(null); return; }
    const productId = form.productId;
    const controller = new AbortController();
    setCost({productId,pending:true});
    api({action:"product-cost",productId},controller.signal).then(data => {
      if (!controller.signal.aborted) setCost({productId,...data.cost});
    }).catch(() => {
      if (!controller.signal.aborted) setCost({productId,error:true});
    });
    return () => controller.abort();
  },[form.productId]);

  const submit = async event => {
    event.preventDefault();
    if (saving.current) return;
    if (!form.productId) { setError("Выбери товар из результатов поиска"); return; }
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = await api({action:"save",requestId:requestId.current,form:{...form,bloggerId:newMode?"":form.bloggerId}});
      setResult(saved.result);
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred("success");
    } catch (problem) { setError(problem.message); }
    finally { saving.current = false; setBusy(false); }
  };
  const startAnother = () => {
    requestId.current = crypto.randomUUID();
    setForm(initial());
    setResult(null);
    setNewMode(false);
    void load();
  };
  const field = (key,label,type="text",required=false,decimal=false) =>
    <label className="tb-field" key={key}>{label}<input type={type} required={required} value={form[key]}
      onChange={event => set(key,event.target.value)} maxLength={2000}
      inputMode={decimal?"decimal":undefined} placeholder={decimal?"0":undefined} /></label>;
  const currentCost = cost?.productId === form.productId ? cost : null;
  const manual = form.prod !== null && form.prod.trim() !== "";
  const total = number(form.integ) + number(form.delivery) + number(manual ? form.prod : currentCost?.value) + (form.buyoutOn ? number(form.buyoutSum) : 0);
  const costNote = !form.productId ? "Подставится после выбора товара" : manual ? "Указано вручную" :
    currentCost?.error ? "Не удалось показать себестоимость. Можно указать сумму вручную" :
    !currentCost || currentCost.pending ? "Подтягиваем себестоимость…" :
    currentCost.value == null ? "Себестоимость не найдена" : "Последняя себестоимость · " + displayDay(currentCost.day);

  return <main className="tb">
    <header><h1>Новая интеграция</h1><p>Мелори</p></header>
    {error && <div role="alert" className="tb-error">{error}
      {!catalog && <button type="button" onClick={load}>Повторить загрузку</button>}
    </div>}
    {result ? <section className="tb-card tb-success">
      <h2>Добавлено в РНП</h2>
      <p>{result.blogger} · {displayDay(result.date)}</p>
      <p>{result.code} · {result.product}</p>
      <button className="tb-primary" onClick={startAnother}>Добавить ещё</button>
    </section> : !catalog ? <p aria-live="polite">{!error && "Загрузка данных…"}</p> :
      <form className="tb-card" onSubmit={submit}>
        <fieldset disabled={busy}>
          <ProductPicker products={catalog.products} value={form.productId} onSelect={selectProduct} />
          <div className="tb-columns">
            {field("date","Дата интеграции","date",true)}
            <label className="tb-field">Формат<select value={form.format} onChange={event => set("format",event.target.value)}>
              {formats.map(format => <option key={format} value={format}>{format || "Выбрать"}</option>)}
            </select></label>
          </div>
          <div className="tb-row tb-blogger-label"><label htmlFor="tb-blogger">Блогер</label>
            <button type="button" className="tb-text-button" onClick={() => setNewMode(!newMode)}>{newMode ? "Выбрать из базы" : "+ Новый блогер"}</button>
          </div>
          {newMode ? <div className="tb-new">
            <input id="tb-blogger" required placeholder="Имя или ник" value={form.newBlogger.name} maxLength={200}
              onChange={event => set("newBlogger",{...form.newBlogger,name:event.target.value})} />
            <details><summary>Профили блогера</summary>
              <div className="tb-detail-fields">
                {[["inst","Instagram"],["tg","Telegram"],["tiktok","TikTok"],["price","Стоимость поста, ₽"],["rating","Оценка (0–5)"],["image","Ссылка на фото"]].map(([key,label]) =>
                  <label className="tb-field" key={key}>{label}
                    <input type={["price","rating"].includes(key)?"text":"url"} inputMode={["price","rating"].includes(key)?"decimal":undefined}
                      value={form.newBlogger[key]} maxLength={2000} onChange={event => set("newBlogger",{...form.newBlogger,[key]:event.target.value})} />
                  </label>)}
              </div>
            </details>
          </div> : <label className="tb-field"><select id="tb-blogger" required value={form.bloggerId} onChange={event => set("bloggerId",event.target.value)}>
            <option value="">Выбрать блогера</option>
            {catalog.bloggers.map(blogger => <option key={blogger.id} value={blogger.id}>{blogger.name}</option>)}
          </select></label>}
          {field("integ","Интеграция, ₽","text",false,true)}
          <details>
            <summary>Дополнительные поля</summary>
            <div className="tb-detail-fields">
              {field("link","Ссылка на публикацию","url")}
              <div className="tb-columns">
                {field("delivery","Доставка, ₽","text",false,true)}
                <label className="tb-field">Товар, ₽
                  <input inputMode="decimal" value={form.productId ? form.prod ?? currentCost?.value ?? "" : ""} disabled={!form.productId}
                    aria-describedby="tb-cost-note" onChange={event => set("prod",event.target.value)}
                    onBlur={() => { if (form.prod !== null && !form.prod.trim()) set("prod",null); }} />
                  <small id="tb-cost-note" aria-live="polite">{costNote}</small>
                </label>
              </div>
              <label className="tb-toggle">Выкупит товар<input type="checkbox" role="switch" checked={form.buyoutOn} onChange={event => set("buyoutOn",event.target.checked)} /></label>
              {form.buyoutOn && field("buyoutSum","Сумма выкупа, ₽","text",false,true)}
              <label className="tb-toggle">Оставит отзыв<input type="checkbox" role="switch" checked={form.reviewOn} onChange={event => set("reviewOn",event.target.checked)} /></label>
              {form.reviewOn && <label className="tb-field">Статус отзыва<select value={form.reviewStatus} onChange={event => set("reviewStatus",event.target.value)}>
                {reviews.map(review => <option key={review}>{review}</option>)}
              </select></label>}
              <label className="tb-field">Примечание<textarea placeholder="Договорённости, сроки и детали" maxLength={10000} value={form.note} onChange={event => set("note",event.target.value)} /></label>
            </div>
          </details>
          <footer><div className="tb-row"><span>Итого</span><strong>{rub.format(total)}</strong></div>
            <button type="submit" className="tb-primary">{busy?"Сохраняем…":"Добавить в РНП"}</button>
          </footer>
        </fieldset>
      </form>}
  </main>;
}
