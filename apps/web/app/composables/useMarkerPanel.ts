import type { Marker } from "~/utils/markers-types";

// The marker shown in the right-hand panel, app-wide: a click on a marker in any chart (or a row of the
// Markers list) opens it, and the one panel host in the app layout draws it. The marker as the caller had
// it shows at once; the panel loads the latest copy behind it. `siblings` is the list it was opened from
// (the chart's markers in time order, the list's rows), for the panel's back and forward buttons.
export function useMarkerPanel() {
  const marker = useState<Marker | null>("marker-panel", () => null);
  const siblings = useState<Marker[]>("marker-panel-siblings", () => []);
  return {
    marker,
    siblings,
    open: (next: Marker, list: Marker[] = []) => {
      siblings.value = list.some((item) => item.id === next.id) ? list : [next];
      marker.value = next;
    },
    close: () => {
      marker.value = null;
    },
  };
}
