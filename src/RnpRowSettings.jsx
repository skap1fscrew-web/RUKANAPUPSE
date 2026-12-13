import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {Check, ChevronDown, ChevronRight, ChevronUp, Folder, FolderOpen, FolderOutput, GripVertical, List, Pencil, Plus, Search, Trash2, X} from "lucide-react";
import {uid} from "./lib/jobState";
import {RNP_REDEMPTION_WINDOW} from "./lib/rnpRowSettings";
import {getActiveRnpRowSet, getVisibleRnpRowIds, moveRnpTreeItem, reorderRnpItems, RNP_BASE_SET} from "./lib/rnpRowSets";
import "./RnpRowSettings.css";

const searchText = value => value.trim().toLocaleLowerCase("ru").replace(/ё/g,"е");
const rowLabel = task => task.id === "redemptionForecast" ? task.label + " · " + RNP_REDEMPTION_WINDOW + " дн." : task.label;
const setVisibility = (rows, ids, visible) => visible
  ? [...new Set([...rows,...ids])] : rows.filter(id => !ids.includes(id));

function Popup({id, anchor, title, width, onClose, children, className = ""}) {
  const panel = useRef(null);
  const closeButton = useRef(null);
  const close = () => {
    onClose();
    anchor.focus({preventScroll:true});
  };

  useLayoutEffect(() => {
    const node = panel.current;
    const place = () => {
      const zoom = node.currentCSSZoom || parseFloat(document.documentElement.style.zoom) || 1;
      const rect = anchor.getBoundingClientRect();
      const panelWidth = Math.min(width,window.innerWidth / zoom - 16);
      const viewportHeight = window.innerHeight / zoom;
      const below = rect.bottom / zoom + 6;
      const above = rect.top / zoom - 6;
      const placeBelow = viewportHeight - below >= 260 || below < viewportHeight / 2;
      node.style.width = panelWidth + "px";
      node.style.left = Math.max(8,Math.min(rect.right / zoom - panelWidth,window.innerWidth / zoom - panelWidth - 8)) + "px";
      node.style.maxHeight = Math.max(0,(placeBelow ? viewportHeight - below : above) - 8) + "px";
      node.style.top = placeBelow ? below + "px" : "";
      node.style.bottom = placeBelow ? "" : viewportHeight - above + "px";
    };
    place();
    if (!node.contains(document.activeElement)) closeButton.current?.focus({preventScroll:true});
    window.addEventListener("resize",place);
    return () => window.removeEventListener("resize",place);
  },[anchor,width]);

  useEffect(() => {
    const outside = event => {
      if (!panel.current?.contains(event.target) && !anchor.contains(event.target)) onClose();
    };
    const scroll = event => {
      if (event.target instanceof Node && !panel.current?.contains(event.target)) onClose();
    };
    document.addEventListener("pointerdown",outside);
    window.addEventListener("scroll",scroll,true);
    return () => {
      document.removeEventListener("pointerdown",outside);
      window.removeEventListener("scroll",scroll,true);
    };
  },[anchor,onClose]);

  return createPortal(<div id={id} role="dialog" aria-labelledby={id+"-title"} ref={panel}
    className={"rnp-settings-popup " + className}
    onKeyDown={event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
    <header className="rnp-settings-heading">
      <h3 id={id+"-title"}>{title}</h3>
      <button ref={closeButton} type="button" className="rnp-settings-icon" aria-label="Закрыть" onClick={close}><X size={15} /></button>
    </header>
    {children(close)}
  </div>,document.body);
}

function Options({items, value, onSelect}) {
  return items.map(({id,name},index) => <button key={id} type="button" className="rnp-settings-option" aria-pressed={id === value}
    onClick={() => onSelect(id)} onKeyDown={event => {
      const last = items.length - 1;
      const next = {ArrowUp:index === 0 ? last : index-1,ArrowDown:index === last ? 0 : index+1,Home:0,End:last}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      event.currentTarget.parentElement.querySelectorAll(":scope > .rnp-settings-option")[next]?.focus();
    }}><span title={name}>{name}</span>{id === value && <Check size={14} aria-hidden="true" />}</button>);
}

export function RnpRowSetMenu({id,anchor,profile,onSelect,onEdit,onClose}) {
  const [problem,setProblem] = useState("");
  return <Popup id={id} anchor={anchor} title="Наборы строк" width={240} onClose={onClose}>
    {close => <div className="rnp-settings-menu">
      <Options items={profile.sets} value={profile.activeId} onSelect={value => {
        if (value === profile.activeId) return close();
        const error = onSelect(value);
        if (error) setProblem(error);
        else close();
      }} />
      <div className="rnp-settings-menu-actions">
        <button type="button" className="rnp-settings-option" onClick={() => onEdit(false)}><List size={14} /> Настроить строки</button>
        <button type="button" className="rnp-settings-option" onClick={() => onEdit(true)}><Plus size={14} /> Новый набор</button>
      </div>
      {problem && <p className="rnp-settings-error" role="status">{problem}</p>}
    </div>}
  </Popup>;
}

export function RnpGeneralSettings({id,anchor,showFund,onToggleFund,onClose}) {
  return <Popup id={id} anchor={anchor} title="Настройки РНП" width={240} onClose={onClose}>
    {() => <label className="rnp-settings-fund">
      <span>Столбец «Фонд»</span><Switch label="Столбец «Фонд»" checked={showFund} onChange={onToggleFund} />
    </label>}
  </Popup>;
}

function Switch({label,checked,onChange}) {
  return <span className="rnp-settings-switch">
    <input type="checkbox" role="switch" checked={checked} aria-label={label}
      onChange={event => onChange(event.target.checked)} />
    <i aria-hidden="true" />
  </span>;
}

function Order({label,index,length,onMove}) {
  return <div className="rnp-settings-order">
    {[-1,1].map(step => <button key={step} type="button" className="rnp-settings-icon"
      disabled={index < 0 || index+step < 0 || index+step >= length} onClick={() => onMove(step)}
      aria-label={(step < 0 ? "Выше: " : "Ниже: ") + label} title={step < 0 ? "Выше" : "Ниже"}>
      {step < 0 ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
    </button>)}
  </div>;
}

export default function RnpRowSettings({id,anchor,catalog,profile,initialCreate,onPreview,onApply,onClose}) {
  const [original] = useState(profile);
  const [draft,setDraft] = useState(profile);
  const [query,setQuery] = useState("");
  const [expandedFolders,setExpandedFolders] = useState([]);
  const [folderPicker,setFolderPicker] = useState(null);
  const [presetMenu,setPresetMenu] = useState(false);
  const [form,setForm] = useState(initialCreate ? "new" : null);
  const [name,setName] = useState("");
  const [error,setError] = useState("");
  const [drop,setDrop] = useState(null);
  const dragging = useRef(null);
  const rowsList = useRef(null);
  const preset = useRef(null);
  const destination = useRef(null);
  const set = getActiveRnpRowSet(draft);
  const base = set.id === RNP_BASE_SET;
  const visible = new Set(getVisibleRnpRowIds(set));
  const folderNodes = base ? set.tree.filter(node => node.rows) : [];
  const needle = searchText(query);
  const matches = rowId => searchText(rowLabel(catalog.tasks.get(rowId))).includes(needle);
  const folderMatches = folderId => searchText(catalog.folders.get(folderId).label).includes(needle);
  const inside = rowId => folderNodes.find(folder => folder.rows.includes(rowId));
  const matchingIds = needle
    ? (base ? set.tree.flatMap(node => node.rows
      ? node.rows.filter(rowId => folderMatches(node.id) || matches(rowId)) : matches(node.id) ? [node.id] : [])
      : [...catalog.tasks.keys()].filter(matches)) : [...catalog.tasks.keys()];

  useEffect(() => { onPreview(draft === original ? null : draft); },[draft,original,onPreview]);
  useLayoutEffect(() => {
    if (presetMenu) preset.current?.querySelector(".rnp-settings-option[aria-pressed=true]")?.focus({preventScroll:true});
    if (folderPicker) destination.current?.querySelector(".rnp-settings-option[aria-pressed=true]")?.focus({preventScroll:true});
  },[presetMenu,folderPicker]);
  useEffect(() => {
    if (!presetMenu && !folderPicker) return;
    const outside = event => {
      if (!preset.current?.contains(event.target)) setPresetMenu(false);
      if (!destination.current?.parentElement.contains(event.target)) setFolderPicker(null);
    };
    document.addEventListener("pointerdown",outside);
    return () => document.removeEventListener("pointerdown",outside);
  },[presetMenu,folderPicker]);

  function updateSet(change) {
    setError("");
    setDraft(previous => ({...previous,sets:previous.sets.map(item => item.id === set.id ? change(item) : item)}));
  }

  function changeVisibility(ids,checked) {
    const key = base ? "visible" : "rows";
    updateSet(item => ({...item,[key]:setVisibility(item[key],ids,checked)}));
  }

  function beginForm(mode) {
    setPresetMenu(false);
    setFolderPicker(null);
    setError("");
    setName(mode === "rename" ? set.name : "");
    setForm(mode);
  }

  function submitName(event) {
    event.preventDefault();
    const label = name.trim();
    const duplicate = draft.sets.some(item => (form !== "rename" || item.id !== set.id) &&
      searchText(item.name) === searchText(label));
    if (!label || duplicate) return setError(duplicate ? "Набор с таким названием уже есть" : "Введите название набора");
    if (form === "rename") updateSet(item => ({...item,name:label}));
    else {
      const newSet = {id:uid(),name:label,rows:[]};
      setDraft(previous => ({activeId:newSet.id,sets:[...previous.sets,newSet]}));
      setQuery("");
    }
    setForm(null);
    setError("");
  }

  function moveTree(rowId,target,placement) {
    updateSet(item => ({...item,tree:moveRnpTreeItem(item.tree,rowId,target,placement)}));
    const owner = placement === "inside" ? target : inside(target)?.id;
    if (owner) setExpandedFolders(previous => setVisibility(previous,[owner],true));
    setFolderPicker(null);
  }

  function moveNode(id,step,owner) {
    updateSet(item => ({...item,tree:owner ? item.tree.map(node => node.id === owner.id
      ? {...node,rows:reorderRnpItems(node.rows,node.rows.indexOf(id),step)} : node)
      : reorderRnpItems(item.tree,item.tree.findIndex(node => node.id === id),step)}));
  }

  function grip(id,label,enabled = true) {
    return <span className="rnp-settings-grip" title={enabled ? "Перетащить: " + label : undefined}
      aria-hidden="true" data-disabled={!enabled || undefined}
      onPointerDown={event => {
        if (!enabled || event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        dragging.current = id;
        event.currentTarget.setPointerCapture(event.pointerId);
      }} onPointerMove={event => {
        if (!dragging.current) return;
        const scroll = rowsList.current.parentElement;
        const bounds = scroll.getBoundingClientRect();
        if (event.clientY < bounds.top+18) scroll.scrollTop -= 12;
        else if (event.clientY > bounds.bottom-18) scroll.scrollTop += 12;
        const target = dropTargetAt(event);
        setDrop(previous => previous?.id === target?.id && previous?.placement === target?.placement ? previous : target);
      }} onPointerUp={finishDrag} onLostPointerCapture={resetDrag}><GripVertical size={16} /></span>;
  }

  function dropTargetAt(event) {
    const source = dragging.current;
    const target = document.elementFromPoint(event.clientX,event.clientY)?.closest("[data-rnp-drop]");
    if (!source || !target || !rowsList.current?.contains(target)) return null;
    const id = target.dataset.rnpDrop;
    if (source === id || (catalog.folders.has(source) && inside(id))) return null;
    if (catalog.folders.has(id) && catalog.tasks.has(source)) {
      return inside(source)?.id === id ? null : {id,placement:"inside"};
    }
    const rect = target.getBoundingClientRect();
    return {id,placement:event.clientY > rect.top+rect.height/2 ? "after" : "before"};
  }

  function resetDrag() {
    dragging.current = null;
    setDrop(null);
  }

  function finishDrag(event) {
    const source = dragging.current;
    const target = dropTargetAt(event);
    resetDrag();
    if (!target) return;
    if (base) moveTree(source,target.id,target.placement);
    else updateSet(item => {
      const rows = item.rows.filter(rowId => rowId !== source);
      rows.splice(rows.indexOf(target.id) + Number(target.placement === "after"),0,source);
      return {...item,rows};
    });
  }

  function renderMetric(id,index,length,owner) {
    const task = catalog.tasks.get(id);
    const label = rowLabel(task);
    const open = folderPicker === id;
    return <li key={id}>
      <div className="rnp-settings-line" data-rnp-drop={base || index >= 0 ? id : undefined}
        data-drop={drop?.id === id ? drop.placement : undefined}>
        {grip(id,label,base || index >= 0)}
        <label className="rnp-settings-metric">
          <span>{label}</span>
          <Switch label={"Показывать строку: " + label} checked={visible.has(id)} onChange={checked => changeVisibility([id],checked)} />
        </label>
        {base && folderNodes.length > 0 && <button type="button" className="rnp-settings-icon rnp-settings-move"
          aria-label={"Переместить в папку: " + label} title="Переместить в папку" aria-expanded={open}
          onClick={() => setFolderPicker(open ? null : id)}><FolderOutput size={15} /></button>}
        <Order label={label} index={index} length={length} onMove={step => {
          if (base) moveNode(id,step,owner);
          else updateSet(item => ({...item,rows:reorderRnpItems(item.rows,item.rows.indexOf(id),step)}));
        }} />
      </div>
      {base && open && <div ref={destination} className="rnp-settings-options rnp-settings-destination" aria-label="Папка назначения" role="group"
        onKeyDown={event => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          event.currentTarget.parentElement.querySelector(".rnp-settings-move")?.focus({preventScroll:true});
          setFolderPicker(null);
        }}>
        <p>Переместить в</p>
        <Options items={[{id:"",name:"Отдельная строка"},...folderNodes.map(folder => ({id:folder.id,name:catalog.folders.get(folder.id).label}))]}
          value={owner?.id ?? ""} onSelect={target => {
            if ((owner?.id ?? "") === target) setFolderPicker(null);
            else moveTree(id,target || null,target ? "inside" : "after");
          }} />
      </div>}
    </li>;
  }

  const lines = base ? set.tree.flatMap((node,index) => {
    if (!node.rows) return !needle || matches(node.id) ? [renderMetric(node.id,index,set.tree.length)] : [];
    const children = node.rows.filter(rowId => !needle || matches(rowId) || folderMatches(node.id));
    if (needle && !children.length) return [];
    const label = catalog.folders.get(node.id).label;
    const expanded = Boolean(needle) || expandedFolders.includes(node.id);
    return [<li key={node.id}>
      <div className="rnp-settings-line" data-rnp-drop={node.id} data-drop={drop?.id === node.id ? drop.placement : undefined}>
        {grip(node.id,label)}
        <button type="button" className="rnp-settings-folder" aria-expanded={expanded} disabled={Boolean(needle)}
          onClick={() => setExpandedFolders(previous => setVisibility(previous,[node.id],!expanded))}>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {expanded ? <FolderOpen size={15} /> : <Folder size={15} />}
          <span>{label}</span><small>{node.rows.length}</small>
        </button>
        <Order label={label} index={index} length={set.tree.length} onMove={step => moveNode(node.id,step)} />
      </div>
      {expanded && <ul className="rnp-settings-folder-rows">
        {children.map(rowId => renderMetric(rowId,node.rows.indexOf(rowId),node.rows.length,node))}
        {!children.length && <li className="rnp-settings-muted">Перетащите сюда строку</li>}
        {!needle && children.length > 0 && <li className="rnp-settings-default">
          <label><input type="checkbox" checked={set.expanded.includes(node.id)} onChange={event => {
            const checked = event.target.checked;
            updateSet(item => ({...item,expanded:setVisibility(item.expanded,[node.id],checked)}));
          }} /> Раскрывать в таблице по умолчанию</label>
        </li>}
      </ul>}
    </li>];
  }) : [...set.rows,...[...catalog.tasks.keys()].filter(rowId => !visible.has(rowId))]
    .filter(rowId => !needle || matches(rowId)).map(rowId => renderMetric(rowId,set.rows.indexOf(rowId),set.rows.length));

  return <Popup id={id} anchor={anchor} title="Настройка строк" width={430} onClose={onClose} className="rnp-settings-editor">
    {close => <>
      <div className="rnp-settings-picker">
        <div ref={preset} className="rnp-settings-preset" onKeyDown={event => {
          if (event.key === "Escape" && presetMenu) {
            event.stopPropagation();
            setPresetMenu(false);
            preset.current?.querySelector(".rnp-settings-select")?.focus({preventScroll:true});
          }
        }}>
          <button type="button" className="rnp-settings-select" disabled={Boolean(form)} aria-expanded={presetMenu}
            aria-label={"Набор строк: " + set.name} onClick={() => setPresetMenu(open => !open)}
            onKeyDown={event => {
              if (event.key !== "ArrowDown") return;
              event.preventDefault();
              setPresetMenu(true);
            }}><span>{set.name}</span><ChevronDown size={15} /></button>
          {presetMenu && <div className="rnp-settings-options" role="group" aria-label="Наборы строк">
            <Options items={draft.sets} value={set.id} onSelect={activeId => {
              if (activeId !== set.id) setDraft(previous => ({...previous,activeId}));
              setPresetMenu(false); setFolderPicker(null); setQuery(""); setError("");
              preset.current?.querySelector(".rnp-settings-select")?.focus({preventScroll:true});
            }} />
          </div>}
        </div>
        <button type="button" className="rnp-settings-button" disabled={Boolean(form)} onClick={() => beginForm("new")}><Plus size={15} /> Новый набор</button>
        {!base && <>
          <button type="button" className="rnp-settings-icon" disabled={Boolean(form)} onClick={() => beginForm("rename")} title="Переименовать набор" aria-label="Переименовать набор"><Pencil size={14} /></button>
          <button type="button" className="rnp-settings-icon rnp-settings-danger" disabled={Boolean(form)} onClick={() => beginForm("delete")} title="Удалить набор" aria-label="Удалить набор"><Trash2 size={14} /></button>
        </>}
      </div>
      {form === "delete" ? <section className="rnp-settings-form" aria-label="Удаление набора">
        <p>Удалить набор «{set.name}»?</p>
        <button type="button" className="rnp-settings-button rnp-settings-danger" onClick={() => {
          setDraft(previous => ({activeId:RNP_BASE_SET,sets:previous.sets.filter(item => item.id !== set.id)}));
          setForm(null); setQuery("");
        }}>Удалить набор</button>
        <button type="button" className="rnp-settings-button" onClick={() => setForm(null)}>Отмена</button>
      </section> : form && <form className="rnp-settings-form" onSubmit={submitName}>
        <input aria-label="Название набора" placeholder="Название набора" value={name} onChange={event => setName(event.target.value)} maxLength={36} autoFocus />
        <button type="submit" className="rnp-settings-button rnp-settings-primary">{form === "new" ? "Создать" : "Переименовать"}</button>
        <button type="button" className="rnp-settings-button" onClick={() => { setForm(null); setError(""); }}>Отмена</button>
      </form>}
      <fieldset disabled={Boolean(form)} className="rnp-settings-list-tools">
        <label className="rnp-settings-search">
          <Search size={16} aria-hidden="true" /><input value={query} onChange={event => { setQuery(event.target.value); setFolderPicker(null); }} type="search" aria-label="Поиск метрик" placeholder="Поиск метрик…" />
        </label>
        <div className="rnp-settings-count">
          <span aria-live="polite">Выбрано {visible.size} из {catalog.tasks.size}</span>
          <div>
            <button type="button" className="rnp-settings-button" disabled={matchingIds.every(rowId => visible.has(rowId))}
              onClick={() => changeVisibility(matchingIds,true)}>{needle ? "Выбрать найденные" : "Выбрать все"}</button>
            <button type="button" className="rnp-settings-button" disabled={!matchingIds.some(rowId => visible.has(rowId))}
              onClick={() => changeVisibility(matchingIds,false)}>{needle ? "Снять найденные" : "Снять все"}</button>
          </div>
        </div>
      </fieldset>
      <div className="rnp-settings-list-head" aria-hidden="true"><span>Метрика</span><span>Порядок</span></div>
      <div className="rnp-settings-scroll">
        {lines.length ? <ul ref={rowsList} className="rnp-settings-rows" aria-label={base ? "Папки и строки базового набора" : "Все показатели"} inert={form ? "" : undefined}>{lines}</ul>
          : <p className="rnp-settings-muted">Метрики не найдены</p>}
      </div>
      <footer className="rnp-settings-footer">
        <button type="button" className="rnp-settings-button" onClick={close}>Отмена</button>
        <p className={error ? "rnp-settings-error" : "rnp-settings-status"} role="status">
          {error || (draft !== original && "Есть несохранённые правки")}
        </p>
        <button type="button" className="rnp-settings-button rnp-settings-primary" disabled={draft === original || Boolean(form)} onClick={() => {
          const problem = onApply(draft,original);
          if (problem) setError(problem);
          else close();
        }}>Применить</button>
      </footer>
    </>}
  </Popup>;
}
