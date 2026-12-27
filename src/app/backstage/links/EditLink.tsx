"use client";

import { useActionState, useEffect, useState } from "react";
import { retryable, submitKeepingDraft } from "@/lib/action-retry";
import {
  OPEN_SELECTS,
  UTM_VALUE_MAX,
  type LinkOptions,
  type TrackingLink,
} from "@/lib/tracking-links";
import { fieldClass, smallButtonClass } from "../ui";
import { editLink, type EditState } from "./actions";
import Combobox from "./Combobox";
import Field from "./Field";

const initial: EditState = {};

export default function EditLink({
  link,
  options,
  onSaved,
  onCancel,
}: {
  link: TrackingLink;
  options: LinkOptions;
  onSaved: (link: TrackingLink) => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState(retryable(editLink), initial);
  const [utm, setUtm] = useState({
    placement: link.placement,
    source: link.source,
    medium: link.medium,
  });
  useEffect(() => {
    if (state.saved) onSaved(state.saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.saved]);

  const err = (field: string) =>
    state.field === field ? (state.error ?? null) : null;
  const combobox = (field: keyof typeof utm, label: string) => (
    <Field label={label} required error={err(field)}>
      <Combobox
        name={field}
        label={label}
        value={utm[field]}
        options={options[field]}
        open={OPEN_SELECTS.has(field)}
        required
        maxLength={UTM_VALUE_MAX}
        onChange={(value) => setUtm((prev) => ({ ...prev, [field]: value }))}
      />
    </Field>
  );

  return (
    <form
      action={action}
      onSubmit={submitKeepingDraft(action)}
      className="grid basis-full gap-4 rounded-lg border border-line bg-cream p-4 md:grid-cols-2"
    >
      <input type="hidden" name="slug" value={link.slug} />
      <input type="hidden" name="campaign" value={link.campaign} />
      <Field
        label="Destination"
        required
        hint="The short link stays the same, so posted links and QR codes go here too."
        error={err("destination")}
        className="md:col-span-2"
      >
        <input
          name="destination"
          type="url"
          required
          defaultValue={link.destination}
          className={fieldClass}
        />
      </Field>
      {combobox("placement", "Location")}
      {combobox("source", "Platform")}
      {combobox("medium", "Medium")}
      <Field label="Label">
        <input
          name="internalName"
          maxLength={120}
          defaultValue={link.internalName}
          className={fieldClass}
        />
      </Field>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm md:col-span-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="active" defaultChecked={link.active} />
          Tracking on (off still redirects)
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="template"
            defaultChecked={link.template}
          />
          Offer as a template
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 md:col-span-2">
        <button type="submit" disabled={pending} className={smallButtonClass}>
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onCancel} className={smallButtonClass}>
          Cancel
        </button>
        <p aria-live="polite" className="text-sm text-meeple">
          {state.error &&
          !["destination", "placement", "source", "medium"].includes(
            state.field ?? "",
          )
            ? state.error
            : null}
        </p>
      </div>
    </form>
  );
}
