import { computed } from "vue";
import { CHART_COLORS, CHART_COLORS_DARK } from "~/utils/chartPalette";

export const useChartPalette = () => {
  const colorMode = useColorMode();
  const palette = computed(() => (colorMode.value === "dark" ? CHART_COLORS_DARK : CHART_COLORS));
  const color = (index: number) => palette.value[index % palette.value.length] as string;
  // The palette's red, for a chart of errors.
  const errorColor = computed(() => palette.value[7] as string);
  return { palette, color, errorColor };
};
