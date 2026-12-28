"use server";

import { revalidatePath } from "next/cache";
import { EXPIRED, requireAccess } from "@/lib/admin-auth";
import { siteOriginFromHeaders } from "@/lib/site-origin";
import {
  parseLinkFields,
  shortUrl,
  type TrackingLink,
} from "@/lib/tracking-links";
import {
  createTrackingLink,
  loadLinkOptions,
  updateTrackingLink,
} from "@/lib/tracking-link-store";

const PATH = "/backstage/links";

type Problem = {
  error?: string;
  /** Field the error belongs to, when it's one field's fault. */
  field?: string;
};
export type CreateState = Problem & {
  created?: { link: TrackingLink; shortUrl: string };
};
export type EditState = Problem & { saved?: TrackingLink };

export async function createLink(
  _prev: CreateState,
  formData: FormData,
): Promise<CreateState> {
  const admin = await requireAccess("links.manage");
  if (!admin) return { error: EXPIRED };

  const origin = await siteOriginFromHeaders();
  const options = await loadLinkOptions();
  const parsed = parseLinkFields(Object.fromEntries(formData), options, origin);
  if (!parsed.ok) return { field: parsed.field, error: parsed.error };

  const link = await createTrackingLink({
    ...parsed.fields,
    createdBy: admin.name,
  });
  if (!link)
    return { field: "slug", error: "That short name is already taken." };
  revalidatePath(PATH);
  return { created: { link, shortUrl: shortUrl(origin, link.slug) } };
}

export async function editLink(
  _prev: EditState,
  formData: FormData,
): Promise<EditState> {
  const admin = await requireAccess("links.manage");
  if (!admin) return { error: EXPIRED };

  const origin = await siteOriginFromHeaders();
  const options = await loadLinkOptions();
  const parsed = parseLinkFields(Object.fromEntries(formData), options, origin);
  if (!parsed.ok) return { field: parsed.field, error: parsed.error };

  const { slug, ...fields } = parsed.fields;
  const saved = await updateTrackingLink(slug, {
    ...fields,
    active: formData.has("active"),
    template: formData.has("template"),
  });
  if (!saved) return { error: "That link no longer exists." };
  revalidatePath(PATH);
  return { saved };
}
