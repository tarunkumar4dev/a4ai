import { PDF_FONT_OPTIONS, type PdfFontOption, normalizePdfFont } from "@/lib/paperBranding";

interface PdfCustomisationControlsProps {
  compactLayout: boolean;
  onCompactLayoutChange: (compactLayout: boolean) => void;
  pdfFont: PdfFontOption;
  onPdfFontChange: (pdfFont: PdfFontOption) => void;
  instanceId?: string;
  compact?: boolean;
}

/**
 * Shared PDF settings controls:
 * 1) Optional two-column Compact Layout checkbox (default unchecked).
 * 2) Fixed 2-option Font selector: CBSE Style (Arial) [default] or Times New Roman.
 * Intentionally omits any font-size controls.
 */
export const PdfCustomisationControls = ({
  compactLayout,
  onCompactLayoutChange,
  pdfFont,
  onPdfFontChange,
  instanceId = "default",
  compact = false,
}: PdfCustomisationControlsProps) => {
  const compactCheckboxId = `pdf-compact-layout-${instanceId}`;
  const fontSelectId = `pdf-font-select-${instanceId}`;

  return (
    <div className={compact ? "space-y-2" : "flex flex-wrap items-center gap-6 pt-2 border-t border-gray-100"}>
      <label
        htmlFor={compactCheckboxId}
        className="flex items-center gap-2 cursor-pointer select-none"
      >
        <input
          id={compactCheckboxId}
          type="checkbox"
          checked={compactLayout}
          onChange={(e) => onCompactLayoutChange(e.target.checked)}
          className="h-3.5 w-3.5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
        />
        <span className="text-xs font-semibold text-gray-700">Compact Layout</span>
      </label>

      <div className={compact ? "flex items-center justify-between gap-2" : "flex items-center gap-2"}>
        <label
          htmlFor={fontSelectId}
          className="text-xs font-semibold text-gray-700 whitespace-nowrap"
        >
          Font:
        </label>
        <select
          id={fontSelectId}
          aria-label="PDF Font"
          value={normalizePdfFont(pdfFont)}
          onChange={(e) => onPdfFontChange(normalizePdfFont(e.target.value))}
          className="text-[11px] font-semibold text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-indigo-400 focus:bg-white"
        >
          {PDF_FONT_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};

export default PdfCustomisationControls;
