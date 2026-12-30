import { Moon, Sun } from "lucide-react";
import { useEffect } from "react";
import { savedStore } from "../lib/store.ts";

const lights = savedStore<"on" | "off">("lights", (saved) => (saved === "on" ? "on" : "off"));

/** Off unless you turn them on, whatever the device is set to. This place is meant to be dark. */
export function LightSwitch() {
  const on = lights.use() === "on";

  useEffect(() => {
    document.documentElement.dataset.lights = on ? "on" : "off";
  }, [on]);

  return (
    <button type="button" className="icon-button" aria-label={on ? "Turn the lights off" : "Turn the lights on"} onClick={() => lights.set(on ? "off" : "on")}>
      {on ? <Moon /> : <Sun />}
    </button>
  );
}
