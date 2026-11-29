import React, { useId } from "react";
import PromptAssistButton from "../PromptAssistButton";

export default function MusicPromptField({
  label, hint, purpose = "music", fieldLabel = label, value = "", onChange, limit, rows, ...inputProps
}) {
  const id = useId();
  const Control = rows ? "textarea" : "input";
  return <div className="studio-field">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={id}>{label}</label>
      <PromptAssistButton value={value} onApply={onChange} purpose={purpose} fieldLabel={fieldLabel} maxLength={limit} />
    </div>
    <Control {...inputProps} id={id} rows={rows} value={value} aria-describedby={hint ? id + "-hint" : undefined}
      onChange={event => onChange(event.target.value)} />
    {hint && <small id={id + "-hint"}>{hint}</small>}
  </div>;
}
