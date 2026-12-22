import { StyleSheet } from "react-native";
import { spacing, typography } from "@liyanlabs/plugin-ui";
export const simulationStyles = StyleSheet.create({
  stack: { gap: spacing.sm },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  subtitle: { ...typography.subheading },
  text: { ...typography.footnote },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: spacing.sm,
    minHeight: 44,
    fontSize: 14,
  },
  json: { minHeight: 96, textAlignVertical: "top", fontFamily: "monospace" },
});
