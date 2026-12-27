import { useEffect, useMemo, useState } from "react";
import { syncableId, useAccountFavorites } from "./accountFavorites.js";
import { favoriteChanges, favoriteKey, readStars, toggleFavorite } from "./myWorks.js";

// Both panels are keyed by owner. Mount once per panel, never per result.
export default function useWorkFavorites(owner) {
  const guest = owner === "guest";
  const account = useAccountFavorites(owner, "works", () => readStars(owner), !guest);
  const [local, setLocal] = useState(() => readStars(owner));
  const stars = useMemo(() => {
    if (guest) return local;
    // Imported files may have arbitrary legacy identifiers. Keep them local
    // without letting the old cache resurrect a remotely removed favorite.
    return new Set([...account.ids, ...[...local].filter(id => !syncableId("works", id))]);
  }, [account.ids, local, guest]);

  useEffect(() => {
    const update = event => {
      if (!event.key || event.key === favoriteKey(owner)) setLocal(readStars(owner));
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, [owner]);

  function toggle(row) {
    if (guest) {
      setLocal(toggleFavorite(owner, readStars(owner), row));
      return;
    }
    for (const [id, save] of favoriteChanges(stars, row)) {
      const key = save && !syncableId("works", id) && syncableId("works", row.alias) ? row.alias : id;
      if (syncableId("works", key)) account.change(key, save);
      else setLocal(toggleFavorite(owner, readStars(owner), {id:key}));
    }
  }

  return { stars, toggle, syncedIds:account.ids, refresh:account.refresh,
    error:account.error, pending:!guest && !account.ready && !account.error };
}
