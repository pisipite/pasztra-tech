import { useCallback, useEffect, useState } from "react";
import { DATA_FILES } from "../../config/dataFiles";
import { dataFileUrl, fetchFreshJson } from "../../dashboardApi";
import type { PersonalSensorData } from "./types";

/** One snapshot for the cover and the sensor charts. */
export function usePersonalSensor(endpoint: string) {
  const [data, setData] = useState<PersonalSensorData | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const url = import.meta.env.DEV
        ? new URL(`${import.meta.env.BASE_URL}data/${DATA_FILES.personalSensor}`, window.location.href)
        : dataFileUrl(endpoint || "./data/dashboard-{range}.json", DATA_FILES.personalSensor);
      const next = await fetchFreshJson<PersonalSensorData>(url);
      if (typeof next.sensorId !== "string" || !Array.isArray(next.points)) throw new Error("Érvénytelen szenzoradat.");
      setClock(Date.now());
      setData(next);
      setMessage("");
    } catch { setMessage("A saját szenzor adatai most nem érhetők el; az utolsó ismert értékek maradnak láthatók."); }
  }, [endpoint]);

  useEffect(() => {
    const initial = window.setTimeout(() => { void load(); }, 0);
    const timer = window.setInterval(() => { setClock(Date.now()); void load(); }, 60_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [load]);

  const refreshLocal = async () => {
    setBusy(true);
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}__personal-sensor/refresh`, { method: "POST" });
      if (!response.ok) throw new Error("A helyi lekérdezés nem sikerült.");
      await load();
    } catch { setMessage("A szenzor most nem frissíthető; az utolsó ismert értékek maradnak láthatók."); }
    finally { setBusy(false); }
  };

  return { data, clock, load, refreshLocal, busy, message };
}

export type PersonalSensorFeed = ReturnType<typeof usePersonalSensor>;
