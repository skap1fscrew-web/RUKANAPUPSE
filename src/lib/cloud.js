import { timewebClient } from "./timewebClient";
import { equalPurchaseValue, mergePurchaseBatches } from "./purchaseBatchMerge";

export function projectTables(project = "melori") {
  if (!["melori", "droprise"].includes(project)) throw new Error("Неизвестный проект");
  const prefix = project === "droprise" ? "droprise_" : "";
  return { products: prefix + "products", jobs: prefix + "jobs", settings: prefix + "settings" };
}

export function createProjectCloud(project = "melori") {
  const tables = projectTables(project);
  const queue = new Map();
  const jobListeners = new Set();
  function write(key, action) {
    const pending = (queue.get(key) || Promise.resolve()).catch(() => {}).then(action);
    queue.set(key, pending);
    pending.finally(() => { if (queue.get(key) === pending) queue.delete(key); }).catch(() => {});
    return pending;
  }


  async function fetchAll() {
    const [{ data: prods, error: e1 }, { data: sett, error: e2 }] = await Promise.all([
      timewebClient.from(tables.products).select("id,data"),
      timewebClient.from(tables.settings).select("key,value").neq("key", "jobs"),
    ]);
    if (e1) throw e1; if (e2) throw e2;
    const products = (prods || []).map((r) => r.data);
    const settings = {};
    (sett || []).forEach((r) => { settings[r.key] = r.value; });
    // Задачи — построчно в отдельной таблице. Если таблицы ещё нет (до миграции),
    // возвращаем null, и приложение откатывается на settings.jobs.
    let jobs = null;
    try {
      const { data: jr, error: e3 } = await timewebClient.from(tables.jobs).select("id,data");
      if (e3 && project !== "melori") throw e3;
      if (!e3 && Array.isArray(jr)) jobs = jr.map((r) => r.data);
    } catch (error) { if (project !== "melori") throw error; /* Старые проекты поддерживают settings.jobs. */ }
    if (jobs === null || jobs.length === 0) {
      const { data, error } = await timewebClient.from(tables.settings).select("value").eq("key", "jobs").maybeSingle();
      if (error) throw error;
      if (data) settings.jobs = data.value;
    }
    if (project !== "melori") {
      const { data, error } = await timewebClient.from("settings").select("value").eq("key", "profiles").maybeSingle();
      if (error) throw error;
      settings.profiles = data?.value || [];
    }
    return { products, settings, jobs };
  }

  async function upsertProduct(p) {
    return timewebClient.from(tables.products).upsert({ id: p.id, data: p, updated_at: new Date().toISOString() });
  }
  async function saveRnpDayEntries(id, key, change) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const { data: row, error: readError } = await timewebClient.from(tables.products).select("data").eq("id", id).maybeSingle();
      if (readError) throw readError;
      const product = row?.data;
      if (!product || product.deletedAt) throw new Error("Товар больше недоступен.");
      const entries = product.rnp?.entries || {};
      const previous = entries[key] || [];
      const updated = change(previous);
      if (updated === previous) return product;
      const data = { ...product, rnp: { ...product.rnp, entries: { ...entries, [key]: updated } } };
      const { data: saved, error: writeError } = await timewebClient.from(tables.products)
        .update({ data }).eq("id", id).eq("data", JSON.stringify(product)).select("data").maybeSingle();
      if (writeError) throw writeError;
      if (saved) return saved.data;
    }
    throw new Error("Данные товара меняются в другой вкладке. Повторите сохранение.");
  }
  async function deleteProductRow(id) {
    return timewebClient.from(tables.products).delete().eq("id", id);
  }
  async function upsertSetting(key, value) {
    return timewebClient.from(key === "profiles" ? "settings" : tables.settings).upsert({ key, value, updated_at: new Date().toISOString() });
  }

  const purchaseBatchKey = "purchaseBatches";
  const settings = () => timewebClient.from(tables.settings);
  async function readPurchaseBatchesRow() {
    const { data, error } = await settings().select("value").eq("key", purchaseBatchKey).maybeSingle();
    if (error) throw error;
    if (data && !Array.isArray(data.value)) throw new Error("Не удалось прочитать список закупок");
    return data;
  }

  async function savePurchaseBatches(base, local, remove) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const row = await readPurchaseBatchesRow();
      const previous = row?.value ?? [];
      const merged = mergePurchaseBatches(base, local, previous);
      if (equalPurchaseValue(previous, merged)) return previous;
      const query = row
        ? settings().update({ value: merged }).eq("key", purchaseBatchKey).eq("value", JSON.stringify(previous))
        : settings().insert({ key: purchaseBatchKey, value: merged });
      const { data, error } = await query.purchaseEdit(remove).select("value").maybeSingle();
      if (error && (row || error.status !== 409)) throw error;
      if (data) return data.value;
    }
    throw new Error("Закупки меняются в другой вкладке. Сохранение будет повторено.");
  }

  // — задачи построчно —
  async function upsertJobRow(j) {
    return timewebClient.from(tables.jobs).upsert({ id: j.id, data: j, updated_at: new Date().toISOString() });
  }
  async function deleteJobRow(id) {
    return timewebClient.from(tables.jobs).delete().eq("id", id);
  }

  async function fetchJob(id) {
    const { data, error } = await timewebClient.from(tables.jobs).select("data").eq("id", id).maybeSingle();
    if (error) throw error;
    return data?.data ?? null;
  }

  async function updateJob(id, previous, job) {
    const { data, error } = await timewebClient.from(tables.jobs)
      .update({ data: job }).eq("id", id).eq("data", previous).select("data").maybeSingle();
    if (error) throw error;
    if (data?.data) for (const listener of jobListeners) listener(data.data);
    return data?.data ?? null;
  }

  function subscribe({ onProduct, onProductDelete, onSetting, onJob, onJobDelete }) {
    if (onJob) jobListeners.add(onJob);
    const ch = timewebClient.channel("rnp-realtime-" + project)
      .on("postgres_changes", { event: "*", schema: "public", table: tables.products }, (payload) => {
        if (payload.eventType === "DELETE") { if (payload.old?.id) onProductDelete(payload.old.id); }
        else if (payload.new?.data) onProduct(payload.new.data);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: tables.settings }, (payload) => {
        if (payload.new?.key) onSetting(payload.new.key, payload.new.value);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: tables.jobs }, (payload) => {
        if (payload.eventType === "DELETE") { if (payload.old?.id && onJobDelete) onJobDelete(payload.old.id); }
        else if (payload.new?.data && onJob) onJob(payload.new.data);
      });
    if (project !== "melori") ch.on("postgres_changes", { event: "*", schema: "public", table: "settings", filter: "key=eq.profiles" }, (payload) => {
      if (payload.new?.key === "profiles") onSetting("profiles", payload.new.value);
    });
    ch.subscribe();
    return () => {
      jobListeners.delete(onJob);
      return timewebClient.removeChannel(ch);
    };
  }


  return {
    fetchAll, subscribe,
    async saveProductPlan(id, before, value) {
      const key = "productPlan:" + id;
      const query = before == null
        ? settings().insert({ key, value })
        : settings().update({ value }).eq("key",key).eq("value",JSON.stringify(before));
      const { data, error } = await query.select("value").maybeSingle();
      if (error && error.status !== 409) throw error;
      if (!data) throw new Error("План уже изменён. Скопируйте свой текст и откройте план заново.");
      return data.value;
    },
    readPurchaseBatches: async () => (await readPurchaseBatchesRow())?.value ?? [],
    savePurchaseBatches: (base, local, remove = []) => write("setting:" + purchaseBatchKey, () => savePurchaseBatches(base, local, remove)),
    fetchReportNotes: async () => {
      const { data, error } = await timewebClient.from(tables.settings).select("key,value").like("key", "report-note:%");
      if (error) throw error;
      return Object.fromEntries((data || []).map((r) => [r.key, r.value]));
    },
    upsertProduct: (row) => write("product:" + row.id, () => upsertProduct(row)),
    saveRnpDayEntries: (id, key, change) => write("product:" + id, () => saveRnpDayEntries(id, key, change)),
    deleteProductRow: (id) => write("product:" + id, () => deleteProductRow(id)),
    upsertJobRow: (row) => write("job:" + row.id, () => upsertJobRow(row)),
    fetchJob: (id) => write("job:" + id, () => fetchJob(id)),
    updateJob: (id, previous, job) => write("job:" + id, () => updateJob(id, previous, job)),
    deleteJobRow: (id) => write("job:" + id, () => deleteJobRow(id)),
    upsertSetting: (key, value) => write("setting:" + key, () => upsertSetting(key, value)),
  };
}
const primary = createProjectCloud("melori");
export const { fetchAll, subscribe, upsertProduct, deleteProductRow, upsertSetting, upsertJobRow, deleteJobRow } = primary;
