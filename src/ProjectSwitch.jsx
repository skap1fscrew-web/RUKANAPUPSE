import meloryLogo from "./assets/melory-logo.png";
import dropriseLogo from "./assets/droprise-logo.png";

export default function ProjectSwitch({ project, onChange, disabled }) {
  return <div role="group" aria-label="Проект" className="ap-segments ap-project shrink-0">
    {[["melori", meloryLogo, "Мелори · Одежда"], ["droprise", dropriseLogo, "Droprise · Электроника"]].map(([id, logo, label]) =>
      <button key={id} type="button" title={label} aria-label={label} aria-pressed={project === id} disabled={disabled}
        onClick={() => onChange(id)}
        className={"overflow-hidden transition " + (project === id ? "" : "opacity-60 hover:opacity-100")}>
        {id === "melori" ? (
          <svg aria-hidden="true" viewBox="30 180 530 165" className="h-4 w-7">
            <image href={logo} width="586" height="552" />
          </svg>
        ) : <img src={logo} alt="" className="h-7 w-7 object-contain" />}
      </button>
    )}
  </div>;
}
