import { createClient } from "@supabase/supabase-js";
import { createTimewebClient } from "./timeweb";
export const isTimeweb = import.meta.env.VITE_DATA_PROVIDER === "timeweb";
const url = import.meta.env.VITE_SUPABASE_URL;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY;
if (!isTimeweb && (!url || !anon)) console.error("Не заданы VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY");
// По умолчанию остаётся действующий Supabase. Новое окружение включается явно при сборке.
export const supabase = isTimeweb ? createTimewebClient() : createClient(url, anon);
export const invokeFunction = (name, options) => isTimeweb
  ? supabase.invoke(name, options)
  : fetch(`${url}/functions/v1/${name}`, options);
