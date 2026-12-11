import React, { useRef, useState } from "react";
import { ImagePlus, Sparkles, X } from "lucide-react";
import {
  MAX_WATERMARK_TEXT_LEN,
  clampWatermarkText,
  validateWatermarkImageFile,
} from "@/lib/paperBranding";

export interface PaperBrandingControlsProps {
  instituteName: string;
  onInstituteNameChange: (val: string) => void;
  teacherName: string;
  onTeacherNameChange: (val: string) => void;
  logoBase64: string;
  onLogoChange: (base64: string) => void;
  watermarkEnabled: boolean;
  onWatermarkEnabledChange: (enabled: boolean) => void;
  watermarkText: string;
  onWatermarkTextChange: (text: string) => void;
  watermarkLogo: boolean;
  onWatermarkLogoChange: (enabled: boolean) => void;
  showIdentityFields?: boolean;
  compact?: boolean;
  instanceId?: string;
}

export const PaperBrandingControls: React.FC<PaperBrandingControlsProps> = ({
  instituteName,
  onInstituteNameChange,
  teacherName,
  onTeacherNameChange,
  logoBase64,
  onLogoChange,
  watermarkEnabled,
  onWatermarkEnabledChange,
  watermarkText,
  onWatermarkTextChange,
  watermarkLogo,
  onWatermarkLogoChange,
  showIdentityFields = true,
  compact = false,
  instanceId = "branding",
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [truncatedNotice, setTruncatedNotice] = useState(false);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const err = validateWatermarkImageFile(file);
    if (err) {
      setUploadError(err);
      return;
    }
    setUploadError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onLogoChange(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleWatermarkTextChange = (raw: string) => {
    const { value, truncated } = clampWatermarkText(raw);
    setTruncatedNotice(truncated);
    onWatermarkTextChange(value);
  };

  return (
    <div className={compact ? "space-y-3" : "space-y-4"} data-testid="paper-branding-controls">
      {showIdentityFields && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={`${instanceId}-institute`}
              className="block text-xs font-semibold text-gray-600 mb-1"
            >
              Institute / School Name
            </label>
            <input
              id={`${instanceId}-institute`}
              type="text"
              maxLength={120}
              value={instituteName}
              onChange={(e) => onInstituteNameChange(e.target.value)}
              placeholder="e.g. Delhi Public School"
              className="w-full h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-gray-900 focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor={`${instanceId}-teacher`}
              className="block text-xs font-semibold text-gray-600 mb-1"
            >
              Teacher Name <span className="text-gray-400 font-normal">(optional)</span>
            </label>
            <input
              id={`${instanceId}-teacher`}
              type="text"
              maxLength={80}
              value={teacherName}
              onChange={(e) => onTeacherNameChange(e.target.value)}
              placeholder="e.g. R. Sharma"
              className="w-full h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-gray-900 focus:outline-none"
            />
          </div>
        </div>
      )}

      <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={watermarkEnabled}
              onChange={(e) => onWatermarkEnabledChange(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 text-gray-900 focus:ring-gray-900"
            />
            <span className="text-xs font-bold text-gray-800 inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              Add Watermark (Preview, PDF &amp; DOCX)
            </span>
          </label>

          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFile}
              className="hidden"
            />
            {logoBase64 ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2 py-1">
                <img
                  src={logoBase64}
                  alt="Logo"
                  className="h-5 w-5 object-contain rounded"
                />
                <span className="text-[11px] font-semibold text-gray-700">Logo added</span>
                <button
                  type="button"
                  onClick={() => onLogoChange("")}
                  title="Remove logo"
                  aria-label="Remove logo"
                  className="text-gray-400 hover:text-red-600 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                Upload Logo
              </button>
            )}
          </div>
        </div>

        {uploadError && (
          <p role="alert" className="text-xs font-medium text-red-600">
            {uploadError}
          </p>
        )}

        {watermarkEnabled && (
          <div className="space-y-2 pt-1 border-t border-gray-200/80">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor={`${instanceId}-wm-text`}
                  className="text-[11px] font-semibold text-gray-600"
                >
                  Watermark Text (defaults to Institute Name if left blank)
                </label>
                <span className="text-[10px] font-mono text-gray-400">
                  {watermarkText.length}/{MAX_WATERMARK_TEXT_LEN}
                </span>
              </div>
              <input
                id={`${instanceId}-wm-text`}
                type="text"
                value={watermarkText}
                onChange={(e) => handleWatermarkTextChange(e.target.value)}
                placeholder={instituteName.trim() || "e.g. A4AI ACADEMY · DO NOT COPY"}
                className="w-full h-9 rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-gray-900 focus:outline-none"
              />
              {truncatedNotice && (
                <p className="mt-1 text-[11px] text-amber-700">
                  Watermark text is limited to {MAX_WATERMARK_TEXT_LEN} characters.
                </p>
              )}
            </div>

            {logoBase64 && (
              <label className="flex items-center gap-2 cursor-pointer text-xs text-gray-700">
                <input
                  type="checkbox"
                  checked={watermarkLogo}
                  onChange={(e) => onWatermarkLogoChange(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-gray-300 text-gray-900"
                />
                <span>Also place faded logo image watermark on pages</span>
              </label>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default PaperBrandingControls;
