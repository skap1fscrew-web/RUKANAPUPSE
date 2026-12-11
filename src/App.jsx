import { useState, useEffect, useMemo, useRef } from "react";
import { supabase, isTimeweb } from "./lib/supabase";
import { createProjectCloud } from "./lib/cloud";
import AssortmentTable from "./AssortmentTable";
import PinnedTask from "./PinnedTask";
import "./controls.css";

export default function App() {
  const [serverReadOnly, setServerReadOnly] = useState(isTimeweb ? null : false);
  useEffect(() => {
    if (!isTimeweb) return;
    let active = true;
    fetch('/api/app-config').then((response) => {
      if (!response.ok) throw new Error('Не удалось проверить режим сервиса');
      return response.json();
    }).then((config) => {
      if (active) setServerReadOnly(config.readOnly === true);
    }).catch(() => {
      if (active) setServerReadOnly(null);
    });
    return () => { active = false; };
  }, []);
  const [session, setSession] = useState(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);
  if (isTimeweb && new URLSearchParams(window.location.search).has("reset")) return <PasswordReset />;
  if (session === undefined) return <div className="flex min-h-screen items-center justify-center text-neutral-400">Загрузка…</div>;
  if (!session) return <Login />;
  return <Workspace key={session.user.id || session.user.email} userEmail={session.user.email} serverReadOnly={serverReadOnly} />;
}

function Workspace({ userEmail, serverReadOnly }) {
  const [project, setProject] = useState(() => {
    try { return localStorage.getItem("allplugs.project") === "droprise" ? "droprise" : "melori"; } catch { return "melori"; }
  });
  const [projectTab, setProjectTab] = useState(null);
  const [pinnedTask, setPinnedTask] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const clouds = useMemo(() => ({
    melori: createProjectCloud("melori"),
    droprise: createProjectCloud("droprise"),
  }), []);
  const taskBoard = useRef(null);
  const taskDock = useRef(null);

  function changeProject(next, tab) {
    setProjectTab(tab);
    try { localStorage.setItem("allplugs.project", next); } catch {}
    setProject(next);
  }

  function unpinTask() {
    if (taskDock.current?.canUnpin() === false) return;
    setExpanded(false);
    setPinnedTask(null);
  }

  function togglePinnedTask(job) {
    if (pinnedTask?.project === project && pinnedTask.id === job.id) {
      unpinTask();
      return;
    }
    if (taskDock.current?.canUnpin() === false) return;
    setExpanded(false);
    setPinnedTask({ project, id: job.id, title: job.title });
  }

  return (
    <>
      <AssortmentTable key={project} initialTab={projectTab} project={project} onProjectChange={changeProject} userEmail={userEmail}
        onSignOut={() => supabase.auth.signOut()} serverReadOnly={serverReadOnly} projectCloud={clouds[project]} taskBoardRef={isTimeweb ? taskBoard : undefined}
        pinnedTaskId={pinnedTask?.project === project ? pinnedTask.id : undefined} onMinimizePinnedTask={() => setExpanded(false)}
        onTogglePinnedTask={isTimeweb ? togglePinnedTask : undefined} />
      {pinnedTask && (
        <PinnedTask key={pinnedTask.project + ":" + pinnedTask.id} ref={taskDock} task={pinnedTask}
          cloud={clouds[pinnedTask.project]} userEmail={userEmail} serverReadOnly={serverReadOnly} expanded={expanded}
          onExpand={() => {
            if (taskBoard.current?.project === pinnedTask.project) taskBoard.current.closeEditor(pinnedTask.id);
            setExpanded(true);
          }}
          onMinimize={() => setExpanded(false)} onUnpin={unpinTask}
          prepare={() => taskBoard.current?.project === pinnedTask.project ? taskBoard.current.flushJob(pinnedTask.id) : undefined} />
      )}
    </>
  );
}

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState("login"); // login | reset

  const signIn = async () => {
    const e = email.trim();
    if (!e || !password) { setErr("Введите e-mail и пароль."); return; }
    setBusy(true); setErr(""); setInfo("");
    const { error } = await supabase.auth.signInWithPassword({ email: e, password });
    setBusy(false);
    if (error) {
      if (/invalid login credentials/i.test(error.message)) setErr("Неверный e-mail или пароль.");
      else setErr(error.message);
    }
  };

  const resetPassword = async () => {
    const e = email.trim();
    if (!e) { setErr("Введите e-mail, на который придёт ссылка для сброса."); return; }
    setBusy(true); setErr(""); setInfo("");
    const { error } = await supabase.auth.resetPasswordForEmail(e, { redirectTo: window.location.origin });
    setBusy(false);
    if (error) setErr(error.message);
    else setInfo(`Ссылка для сброса пароля отправлена на ${e}.`);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-100 p-4">
      <div className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold text-neutral-900">Вход в allplugs</h1>

        {mode === "login" ? (
          <>
            <p className="mt-1 text-sm text-neutral-500">Введите рабочий e-mail и пароль.</p>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              autoComplete="username"
              className="mt-4 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm focus:border-orange-400 focus:outline-none focus:ring-2 focus:ring-orange-200"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && signIn()}
              placeholder="Пароль"
              autoComplete="current-password"
              className="mt-2 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm focus:border-orange-400 focus:outline-none focus:ring-2 focus:ring-orange-200"
            />
            {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
            {info && <p className="mt-2 text-sm text-green-700">{info}</p>}
            <button onClick={signIn} disabled={busy} className="mt-3 w-full rounded-lg bg-neutral-900 px-3 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-60">
              {busy ? "Входим…" : "Войти"}
            </button>
            <button onClick={() => { setMode("reset"); setErr(""); setInfo(""); }} className="mt-3 w-full text-center text-xs text-neutral-400 hover:text-neutral-600">
              Забыли пароль?
            </button>
          </>
        ) : (
          <>
            <p className="mt-1 text-sm text-neutral-500">Введите e-mail — пришлём ссылку для сброса пароля.</p>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && resetPassword()}
              placeholder="you@company.com"
              autoComplete="username"
              className="mt-4 w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm focus:border-orange-400 focus:outline-none focus:ring-2 focus:ring-orange-200"
            />
            {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
            {info && <p className="mt-2 text-sm text-green-700">{info}</p>}
            <button onClick={resetPassword} disabled={busy} className="mt-3 w-full rounded-lg bg-neutral-900 px-3 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-60">
              {busy ? "Отправляем…" : "Отправить ссылку"}
            </button>
            <button onClick={() => { setMode("login"); setErr(""); setInfo(""); }} className="mt-3 w-full text-center text-xs text-neutral-400 hover:text-neutral-600">
              ← Назад ко входу
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function PasswordReset() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event) {
    event.preventDefault(); setBusy(true); setError("");
    try { await supabase.confirmReset(new URLSearchParams(window.location.search).get("reset"), password); window.location.replace(window.location.pathname); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <div className="flex min-h-screen items-center justify-center bg-neutral-100 p-4"><form onSubmit={save} className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm"><h1 className="text-lg font-semibold">Новый пароль</h1><input aria-label="Новый пароль" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Не менее 10 символов" className="mt-4 w-full rounded-lg border border-neutral-200 px-3 py-2" />{error && <p className="mt-2 text-sm text-red-600">{error}</p>}<button disabled={busy} className="mt-3 w-full rounded-lg bg-neutral-900 px-3 py-2 text-white disabled:opacity-60">{busy ? "Сохраняем…" : "Сохранить пароль"}</button></form></div>;
}
