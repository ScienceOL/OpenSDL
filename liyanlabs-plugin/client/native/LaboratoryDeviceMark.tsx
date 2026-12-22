import { useThemeColors } from "@liyanlabs/plugin-ui";
import { Image, Text, View } from "react-native";
import {
  laboratoryDeviceIdentity,
  laboratoryDeviceTile,
} from "../shared/core/laboratoryDeviceIdentity";
import type { LaboratoryEntry } from "../shared/core/laboratoryDevices";

export function LaboratoryDeviceMark({ entry }: { entry: LaboratoryEntry }) {
  const { colors } = useThemeColors();
  const identity = laboratoryDeviceIdentity(entry);
  const manufacturer =
    identity.kind === "manufacturer" ? identity.manufacturer : undefined;
  const mark =
    manufacturer?.mark ??
    (identity.kind === "glyph" ? identity.glyph : undefined);
  const backgroundColor = manufacturer
    ? manufacturer.darkBackground
      ? "#0a0a0a"
      : "#fff"
    : colors.surfaceRaised;

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: laboratoryDeviceTile.width,
        height: laboratoryDeviceTile.height,
        flexShrink: 0,
        borderRadius: 6,
        backgroundColor,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {mark !== undefined && (
        <Image
          source={typeof mark === "number" ? mark : { uri: mark }}
          resizeMode="contain"
          style={
            manufacturer
              ? {
                  width: laboratoryDeviceTile.width - 4,
                  height: laboratoryDeviceTile.height - 4,
                }
              : {
                  width: laboratoryDeviceTile.glyph,
                  height: laboratoryDeviceTile.glyph,
                  tintColor: colors.text,
                }
          }
        />
      )}
      {identity.kind === "axis" && (
        <Text
          style={{
            color: colors.text,
            fontSize: 18,
            lineHeight: 22,
            fontWeight: "700",
          }}
        >
          {identity.axis}
        </Text>
      )}
    </View>
  );
}
