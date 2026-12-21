import { createContext, useEffect, useRef, useState } from "react";

export const AccountContext = createContext(null);

export async function avatarRequest(headers, method, signal, file) {
  const response = await fetch("/api/account/avatar", {
    method, credentials: "include", cache: "no-store", signal,
    headers: file ? { ...headers, "Content-Type": file.type } : headers,
    body: file,
  });
  if (method === "GET" && response.ok) {
    if (response.status === 204) return null;
    const blob = await response.blob();
    if (blob.type === "image/webp" && blob.size) return blob;
    throw new Error("头像暂时无法显示。");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.detail || data.user_message || "头像未能同步，请稍后重试。");
  }
  return file || null;
}

export function useAccountAvatar(owner, headers) {
  const [image, setImage] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(null);

  useEffect(() => () => { if (image?.src) URL.revokeObjectURL(image.src); }, [image]);

  async function sync(method, file) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const timer = setTimeout(() => controller.abort(), 15000);
    setSaving(method !== "GET");
    setError(null);
    try {
      const blob = await avatarRequest(headers, method, controller.signal, file);
      if (pending.current !== controller) return false;
      setImage(blob ? { owner, src: URL.createObjectURL(blob) } : null);
      return true;
    } catch (err) {
      if (pending.current === controller) {
        const message = method === "GET" ? "头像加载失败。" :
          err.name === "AbortError" ? "头像同步超时，请重试。" : err.message;
        setError({ owner, message });
      }
      return false;
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) { pending.current = null; setSaving(false); }
    }
  }

  useEffect(() => {
    setImage(null);
    if (owner) void sync("GET");
    return () => { pending.current?.abort(); pending.current = null; };
    // Refreshing the access token should not interrupt a pending upload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner]);

  return {
    src: image?.owner === owner ? image?.src : null,
    error: error?.owner === owner ? error?.message : null,
    saving,
    retry: () => sync("GET"),
    save: file => sync(file ? "PUT" : "DELETE", file),
  };
}
