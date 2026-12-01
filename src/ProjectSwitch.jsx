import meloryLogo from "./assets/melory-logo.png";
import dropriseLogo from "./assets/droprise-logo.png";

export default function ProjectSwitch({ project, onChange, disabled }) {
  return <div role="group" aria-label="Проект" className="inline-flex h-[42px] shrink-0 items-center gap-1 rounded-xl border-[0.5px] border-[#CBCFD8] bg-white p-1">
    {[["melori", meloryLogo, "Мелори · Одежда"], ["droprise", dropriseLogo, "Droprise · Электроника"]].map(([id, logo, label]) =>
      <button key={id} type="button" title={label} aria-label={label} aria-pressed={project === id} disabled={disabled}
        onClick={() => onChange(id)}
        className={"grid h-8 w-[34px] place-items-center rounded-lg border-0 transition disabled:opacity-50 " + (project === id ? "bg-[#1E2023] shadow-[0_0_0_2px_#1E2023]" : "bg-transparent opacity-60 hover:opacity-100")}>
        <span className="grid h-7 w-7 place-items-center overflow-hidden rounded-md bg-white">{id === "melori" ? (
          <svg aria-hidden="true" viewBox="30 180 530 165" className="h-4 w-7">
            <image href={logo} width="586" height="552" />
          </svg>
        ) : <img src={logo} alt="" className="h-7 w-7 object-contain" />}</span>
      </button>
    )}
  </div>;
}
