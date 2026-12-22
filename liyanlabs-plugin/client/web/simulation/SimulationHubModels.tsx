import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { Button } from "@liyanlabs/plugin-ui";
import { StatefulButton } from "@liyanlabs/plugin-ui";
import { Input } from "@liyanlabs/plugin-ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@liyanlabs/plugin-ui";
import {
  useSimulationHubAssets,
  type SimulationHubModelsProps,
} from "../../shared/hooks/useSimulationHubAssets";

export function SimulationHubModels(props: SimulationHubModelsProps) {
  const picker = useSimulationHubAssets(props);
  const { t } = useTranslation();
  return (
    <section
      aria-label={t("capsule.simulation.hubModel")}
      className="osdl:space-y-3 osdl:pt-2"
    >
      <p className="osdl:break-words osdl:text-2xs osdl:text-muted-foreground">
        {t("capsule.simulation.boundModel")}:{" "}
        <span className="osdl:font-mono">{picker.current}</span>
      </p>
      <Input
        value={picker.search}
        onChange={(event) => picker.setSearch(event.target.value)}
        aria-label={t("capsule.simulation.searchHubModels")}
        placeholder={t("capsule.simulation.searchHubModels")}
        leading={
          <Search className="osdl:size-3.5 osdl:text-muted-foreground" />
        }
        wrapperClassName="h-9"
        className="osdl:text-xs"
      />
      {picker.query.isLoading && (
        <p role="status" className="osdl:text-xs osdl:text-muted-foreground">
          {t("capsule.simulation.modelLoading")}
        </p>
      )}
      {picker.query.isError && (
        <div
          role="alert"
          className="osdl:space-y-2 osdl:text-xs osdl:text-destructive"
        >
          <p>{t("capsule.simulation.hubLoadFailed")}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void picker.query.refetch()}
          >
            {t("capsule.simulation.retryHub")}
          </Button>
        </div>
      )}
      {!picker.query.isLoading &&
        !picker.query.isError &&
        !picker.hasAssets && (
          <p className="osdl:text-xs osdl:text-muted-foreground">
            {t("capsule.simulation.hubEmpty")}
          </p>
        )}
      <Select
        value={picker.key}
        disabled={props.disabled || picker.state === "loading"}
        onValueChange={picker.select}
      >
        <SelectTrigger
          aria-label={t("capsule.simulation.selectHubModel")}
          className="osdl:h-9 osdl:text-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {picker.options.map(({ value, label }) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <StatefulButton
        state={picker.state}
        disabled={!picker.canApply}
        loadingText={t("capsule.simulation.applyingModel")}
        successText={t(
          picker.restoring
            ? "capsule.simulation.commandSent"
            : "capsule.simulation.modelApplied",
        )}
        errorText={t("capsule.simulation.tryAgain")}
        className="osdl:h-9 osdl:w-full osdl:text-xs"
        onClick={() => void picker.apply()}
      >
        {t(
          picker.restoring
            ? "capsule.simulation.restoreSavedPreview"
            : "capsule.simulation.applyHubModel",
        )}
      </StatefulButton>
      {picker.state === "error" && (
        <p role="alert" className="osdl:text-xs osdl:text-destructive">
          {t("capsule.simulation.assetFailed")}
        </p>
      )}
    </section>
  );
}
