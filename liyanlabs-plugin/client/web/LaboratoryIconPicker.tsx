import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { LoaderCircle, RotateCcw, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  isCustomLaboratoryIcon,
  laboratoryIcons,
  normalizeLaboratoryIconValue,
} from "../shared/contract";
import {
  processLaboratoryIconFile,
  type LaboratoryIconUploadErrorCode,
} from "./laboratoryIconUpload";
import { LaboratoryPresetEmblem } from "./laboratoryPresetEmblems";

export function LaboratoryProfileIcon({
  icon,
  className,
  imageClassName,
  fill = false,
}: {
  readonly icon?: string;
  readonly className?: string;
  readonly imageClassName?: string;
  readonly fill?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (isCustomLaboratoryIcon(icon) && failedSrc !== icon) {
    const resolvedImageClassName = fill
      ? "osdl:block osdl:size-full osdl:object-cover"
      : (imageClassName ??
        `osdl:block osdl:object-cover${className ? ` ${className}` : ""}`);
    return (
      <img
        src={icon}
        alt=""
        aria-hidden="true"
        draggable={false}
        onError={() => setFailedSrc(icon)}
        className={resolvedImageClassName}
      />
    );
  }
  return <LaboratoryPresetEmblem icon={icon} className={className} />;
}

export interface LaboratoryIconPickerProps {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly tone?: "neutral" | "virtual";
  readonly size?: "sm" | "md";
  readonly onChange: (icon: string) => void;
}

export function LaboratoryIconPicker({
  value,
  label,
  disabled = false,
  tone = "virtual",
  size = "sm",
  onChange,
}: LaboratoryIconPickerProps) {
  const { t: translate } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadSequenceRef = useRef(0);
  const disabledRef = useRef(disabled);
  const onChangeRef = useRef(onChange);
  disabledRef.current = disabled;
  onChangeRef.current = onChange;
  const [processing, setProcessing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploadError, setUploadError] =
    useState<LaboratoryIconUploadErrorCode | null>(null);

  useEffect(() => {
    return () => {
      uploadSequenceRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (disabled) {
      uploadSequenceRef.current += 1;
      setProcessing(false);
      setDragging(false);
    }
  }, [disabled]);

  useEffect(() => {
    uploadSequenceRef.current += 1;
    setProcessing(false);
    setUploadError(null);
  }, [value]);

  const normalizedValue = normalizeLaboratoryIconValue(value);
  const hasCustomIcon = isCustomLaboratoryIcon(normalizedValue);
  const uploadDisabled = disabled || processing;
  const uploadKeys = "app.devicesPanel.profile.iconUpload";
  const selectedClass =
    tone === "neutral"
      ? "osdl:border-foreground osdl:bg-accent osdl:text-accent-foreground"
      : "osdl:border-indigo-500 osdl:bg-indigo-500/12 osdl:text-indigo-600 osdl:dark:border-indigo-400 osdl:dark:text-indigo-300";
  const previewToneClass = hasCustomIcon
    ? "osdl:border-border osdl:bg-muted/30"
    : tone === "neutral"
      ? "osdl:border-border osdl:bg-muted/50 osdl:text-foreground"
      : "osdl:border-indigo-500/25 osdl:bg-indigo-500/10 osdl:text-indigo-600 osdl:dark:border-indigo-400/25 osdl:dark:text-indigo-300";
  const dragBorderClass =
    tone === "neutral"
      ? "osdl:border-foreground osdl:bg-accent/60"
      : "osdl:border-indigo-500 osdl:bg-indigo-500/12 osdl:dark:border-indigo-400";
  const tileSizeClass = size === "md" ? "osdl:size-9" : "osdl:size-8";
  const gapClass = size === "md" ? "osdl:gap-2" : "osdl:gap-1.5";

  function selectPresetIcon(nextIcon: string) {
    if (disabledRef.current) return;
    uploadSequenceRef.current += 1;
    setProcessing(false);
    setUploadError(null);
    onChangeRef.current(nextIcon);
  }

  async function handleFile(file: File | undefined) {
    if (!file || disabledRef.current) return;
    const requestSequence = uploadSequenceRef.current + 1;
    uploadSequenceRef.current = requestSequence;
    setUploadError(null);
    setProcessing(true);
    try {
      const result = await processLaboratoryIconFile(file);
      if (
        uploadSequenceRef.current !== requestSequence ||
        disabledRef.current
      ) {
        return;
      }
      if (result.ok) {
        onChangeRef.current(result.dataUrl);
      } else {
        setUploadError(result.code);
      }
    } catch {
      if (
        uploadSequenceRef.current === requestSequence &&
        !disabledRef.current
      ) {
        setUploadError("encodeFailed");
      }
    } finally {
      if (uploadSequenceRef.current === requestSequence) {
        setProcessing(false);
      }
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    const selectedFile = event.target.files?.[0];
    event.target.value = "";
    void handleFile(selectedFile);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (uploadDisabled) return;
    if (!dragging) {
      setDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    if (dragging) {
      setDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (uploadDisabled) return;
    void handleFile(event.dataTransfer.files?.[0]);
  }

  return (
    <div data-slot="laboratory-icon-picker" className="osdl:space-y-3">
      <div className="osdl:flex osdl:items-center osdl:gap-3">
        <div
          data-slot="laboratory-icon-preview"
          data-dragging={dragging ? "true" : "false"}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`osdl:relative osdl:grid osdl:size-12 osdl:shrink-0 osdl:place-items-center osdl:overflow-hidden osdl:rounded-sm osdl:border osdl:transition-colors ${
            dragging ? dragBorderClass : previewToneClass
          }`}
        >
          <LaboratoryProfileIcon
            icon={normalizedValue}
            fill
            className="osdl:size-6"
          />
          {processing && (
            <span className="osdl:absolute osdl:inset-0 osdl:grid osdl:place-items-center osdl:bg-background/70">
              <LoaderCircle
                aria-hidden="true"
                className="osdl:size-4 osdl:text-foreground osdl:motion-safe:animate-spin"
              />
            </span>
          )}
        </div>

        <div className="osdl:min-w-0 osdl:flex-1 osdl:space-y-1.5">
          <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploadDisabled}
              aria-label={translate(
                hasCustomIcon
                  ? `${uploadKeys}.replace`
                  : `${uploadKeys}.upload`,
              )}
              onChange={handleInputChange}
              className="osdl:sr-only"
            />
            <button
              type="button"
              data-slot="laboratory-icon-upload"
              disabled={uploadDisabled}
              onClick={() => fileInputRef.current?.click()}
              className="osdl:inline-flex osdl:h-7 osdl:cursor-pointer osdl:items-center osdl:gap-1.5 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-background osdl:px-2.5 osdl:text-xs osdl:font-medium osdl:text-foreground osdl:transition-colors osdl:hover:bg-accent osdl:hover:text-accent-foreground osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-ring osdl:disabled:cursor-not-allowed osdl:disabled:opacity-50"
            >
              {processing ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="osdl:size-3.5 osdl:motion-safe:animate-spin"
                />
              ) : (
                <Upload aria-hidden="true" className="osdl:size-3.5" />
              )}
              <span>
                {translate(
                  processing
                    ? `${uploadKeys}.processing`
                    : hasCustomIcon
                      ? `${uploadKeys}.replace`
                      : `${uploadKeys}.upload`,
                )}
              </span>
            </button>
            {hasCustomIcon && (
              <button
                type="button"
                data-slot="laboratory-icon-reset"
                disabled={disabled}
                onClick={() => selectPresetIcon("flask")}
                className="osdl:inline-flex osdl:h-7 osdl:cursor-pointer osdl:items-center osdl:gap-1 osdl:rounded-sm osdl:border osdl:border-transparent osdl:px-2 osdl:text-xs osdl:font-medium osdl:text-muted-foreground osdl:transition-colors osdl:hover:bg-accent osdl:hover:text-foreground osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-ring osdl:disabled:cursor-not-allowed osdl:disabled:opacity-50"
              >
                <RotateCcw aria-hidden="true" className="osdl:size-3" />
                <span>{translate(`${uploadKeys}.reset`)}</span>
              </button>
            )}
          </div>
          <p className="osdl:text-[11px] osdl:leading-snug osdl:text-muted-foreground">
            {translate(`${uploadKeys}.hint`)}
          </p>
          {uploadError && (
            <p role="alert" className="osdl:text-xs osdl:text-destructive">
              {translate(`${uploadKeys}.errors.${uploadError}`)}
            </p>
          )}
        </div>
      </div>

      <div className="osdl:space-y-1.5">
        <p className="osdl:text-[11px] osdl:font-medium osdl:text-muted-foreground">
          {translate(`${uploadKeys}.presetsLabel`)}
        </p>
        <div
          role="radiogroup"
          aria-label={label}
          className={`osdl:flex osdl:flex-wrap ${gapClass}`}
        >
          {laboratoryIcons.map((candidate) => {
            const selected = normalizedValue === candidate;
            const iconLabel = translate(
              `app.devicesPanel.profile.icons.${candidate}`,
              { defaultValue: candidate },
            );
            return (
              <button
                key={candidate}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={iconLabel}
                title={iconLabel}
                disabled={disabled}
                onClick={() => selectPresetIcon(candidate)}
                className={`osdl:grid osdl:cursor-pointer osdl:place-items-center osdl:rounded-sm osdl:border osdl:transition-colors osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-ring osdl:disabled:cursor-not-allowed osdl:disabled:opacity-50 ${tileSizeClass} ${
                  selected
                    ? selectedClass
                    : "osdl:border-border osdl:bg-background osdl:text-muted-foreground osdl:hover:text-foreground"
                }`}
              >
                <LaboratoryProfileIcon
                  icon={candidate}
                  className="osdl:size-[18px]"
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
