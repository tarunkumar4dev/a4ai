import i18n from "i18next";
import { initReactI18next } from "react-i18next";

// Minimal example resources; extend as needed
const resources = {
  "en-US": {
    translation: {
      hello: "Hello",
      documentType: { test: "Test", assignment: "Assignment" },
      assignmentMode: {
        badge: "Assignment",
        instituteName: "Institute / School Name",
        teacherName: "Teacher Name",
        watermarkToggle: "Add Watermark (Preview, PDF & DOCX)",
        watermarkText: "Watermark Text",
        noTypesError: "Select at least one question type to generate.",
        downloadPaperPdf: "Assignment (PDF)",
        downloadAnswerKeyPdf: "Solutions / Answer Key (PDF)",
      },
      questionTypes: {
        MCQ: "MCQ",
        Short: "Short Answer",
        Long: "Long Answer",
        "Assertion-Reason": "Assertion-Reason",
        "Case-Study": "Case-Study",
      },
    },
  },
  "hi-IN": {
    translation: {
      hello: "नमस्ते",
      documentType: { test: "परीक्षा (Test)", assignment: "असाइनमेंट (Assignment)" },
      assignmentMode: {
        badge: "असाइनमेंट",
        instituteName: "संस्थान / विद्यालय का नाम",
        teacherName: "शिक्षक का नाम",
        watermarkToggle: "वॉटरमार्क जोड़ें (प्रिव्यू, PDF व DOCX)",
        watermarkText: "वॉटरमार्क टेक्स्ट",
        noTypesError: "कृपया कम से कम एक प्रश्न प्रकार चुनें।",
        downloadPaperPdf: "असाइनमेंट (PDF)",
        downloadAnswerKeyPdf: "उत्तर कुंजी व हल (PDF)",
      },
      questionTypes: {
        MCQ: "बहुविकल्पीय (MCQ)",
        Short: "लघु उत्तरीय",
        Long: "दीर्घ उत्तरीय",
        "Assertion-Reason": "अभिकथन-कारण (Assertion-Reason)",
        "Case-Study": "केस-स्टडी आधारित (Case-Study)",
      },
    },
  },
  "bn-IN": { translation: { hello: "হ্যালো" } },
  "es-ES": { translation: { hello: "Hola" } },
  "pt-BR": { translation: { hello: "Olá" } },
  "fr-FR": { translation: { hello: "Bonjour" } },
  "ar-SA": { translation: { hello: "مرحبا" } },
  "id-ID": { translation: { hello: "Halo" } },
};

const stored = typeof window !== "undefined" ? localStorage.getItem("a4ai.locale") : null;
const browser = typeof navigator !== "undefined" ? navigator.language : "en-US";
const initial = stored || (resources[browser as keyof typeof resources] ? browser : "en-US");

i18n
  .use(initReactI18next)
  .init({
    resources,
    lng: initial,
    fallbackLng: "en-US",
    interpolation: { escapeValue: false },
  });

export default i18n;
