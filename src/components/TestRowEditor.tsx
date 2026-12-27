// src/components/TestRowEditor.tsx
// ──────────────────────────────────────────────────────────────────────
// V9 — Quantity / Marks / Difficulty selection persistence fix (Controller)
//
// v9 changes vs v8:
//   - Quantity, Marks, and Difficulty selects migrated from `register`
//     to react-hook-form <Controller> in BOTH MobileCard and TableRow.
//     WHY: same mobile snap-back that hit Topic/Subtopic in v8. The rows are
//     memo()'d and the native mobile picker fires its change a render tick
//     late, so an uncontrolled register-select re-paints from its default
//     (quantity → 5, difficulty → "Medium") right after the user picks.
//     Controller binds field.value/field.onChange through RHF's own
//     subscription, so the rendered value matches form state in the same
//     render — no snap-back.
//   - `register` removed from useFormContext destructure in MobileCard and
//     TableRow (no longer used after the migration).
//
// Retained from v8:
//   - Topic & Subtopic via <Controller> (mobile selection persistence).
//   - Chapter change auto-clears that row's subtopic.
//   - Mobile chapter select ChevronDown affordance.
//
// Retained from v7.1:
//   - Complete Class XII Maths subtopics (all 13 NCERT chapters)
//   - prevKeyRef = "" (no false reset on first render)
//   - AbortController fetch, mock fallback, English pseudo-chapters
// ──────────────────────────────────────────────────────────────────────

import React, { useRef, memo, useCallback, forwardRef, useState, useEffect } from "react";
import { useFieldArray, useFormContext, Controller } from "react-hook-form";
import {
  GripVertical, Trash2, PlusCircle, FileText, BookOpen,
  AlignLeft, ListChecks, ArrowLeftRight, Loader2, AlertCircle, ChevronDown, Sparkles, HelpCircle, Layers,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "@/lib/api";
import { backendUrl } from "@/lib/apiBase";
import {
  buildFallbackMathsPayload,
  canonicalizeClassGrade,
  getSubtopicsForMathsChapter,
  isSyncedMathsClass,
  type MathsChapterItem,
  type MathsClassSyllabus,
} from "@/lib/syllabus";

// ==================== TYPES ====================
interface SimpleRowData {
  id: string;
  topic: string;
  subtopic?: string;
  quantity: number;
  marks: number;
  difficulty: "Easy" | "Medium" | "Hard" | "Mixed";
  format: "MCQ" | "Short" | "Long" | "Essay" | "JournalEntry" | "Ledger" | "TrialBalance";
}

interface ChapterGroup {
  book: string;
  chapter_type: string;
  label: string;
  // topics / hasNcertText: sent for a class + subject the backend has the official CBSE syllabus for
  chapters: { name: string; label?: string; order: number | null; hasNcertChunks?: boolean; topics?: string[]; hasNcertText?: boolean }[];
}

interface RowProps {
  index: number;
  field: { id: string };
  availableTopics: string[];
  chapterGroups: ChapterGroup[] | null;
  subtopicsMap: Record<string, string[]>;
  chaptersLoading: boolean;
  remove: (index: number) => void;
  isCbseMode?: boolean;
  mathsSyllabusClass?: MathsClassSyllabus | null;
  mathsSubtopicsByKey?: Record<string, string[]>;
  chapterMetaByName?: Record<string, MathsChapterItem>;
}

interface FormValues {
  classGrade: string;
  subject: string;
  course?: "041" | "241";
  includeFormative?: boolean;
  useNCERT: boolean;
  ncertChapters: string[];
  simpleData: SimpleRowData[];
}

// API base: backendUrl() in src/lib/apiBase.ts (also covers the LAN dev host on :8000).

// ==================== MOCK FALLBACK (non-Maths; Maths Classes 10-12 use syllabus API) ====================
// Used only when the backend cannot be reached. Science = the 13 chapters of the CBSE 2026-27 Class 10 syllabus,
// named as the backend names them (app/services/cbse_syllabus.py).
const MOCK_CHAPTERS: Record<string, string[]> = {
  Science: [
    "Chemical Reactions and Equations",
    "Acids, Bases and Salts",
    "Metals and Non-metals",
    "Carbon and its Compounds",
    "Life Processes",
    "Control and Coordination",
    "How do Organisms Reproduce?",
    "Heredity",
    "Light - Reflection and Refraction",
    "The Human Eye and the Colourful World",
    "Electricity",
    "Magnetic Effects of Electric Current",
    "Our Environment",
  ],
};

// ==================== API: FETCH CHAPTERS ====================
interface ChaptersFetchResult {
  flat: string[];
  groups: ChapterGroup[] | null;
  subtopics?: Record<string, string[]>;
  mathsClass?: MathsClassSyllabus | null;
  mathsSubtopicsByKey?: Record<string, string[]>;
  chapterMetaByName?: Record<string, MathsChapterItem>;
}

function shapeMathsSyllabusResult(
  classSyllabus: MathsClassSyllabus,
  subtopicsByKey: Record<string, string[]>,
): ChaptersFetchResult {
  const flat: string[] = [];
  const groups: ChapterGroup[] = [];
  const subtopics: Record<string, string[]> = {};
  const chapterMetaByName: Record<string, MathsChapterItem> = {};

  for (const unit of classSyllabus.units) {
    const unitChs: ChapterGroup["chapters"] = [];
    for (const ch of unit.chapters) {
      flat.push(ch.name);
      subtopics[ch.name] = subtopicsByKey[`${classSyllabus.class_grade}:${ch.id}`] ?? ch.subtopics ?? [];
      chapterMetaByName[ch.name] = ch;
      unitChs.push({
        name: ch.name,
        order: ch.ncert_chapter_no ?? ch.number,
        hasNcertChunks: ch.has_ncert_chunks,
        label: `${ch.number}. ${ch.name}${ch.name_hi ? ` (${ch.name_hi})` : ""}`,
      });
    }
    if (unitChs.length > 0) {
      groups.push({
        book: unit.id,
        chapter_type: "unit",
        label: `Unit ${unit.roman}: ${unit.name} (${unit.marks} marks)`,
        chapters: unitChs,
      });
    }
  }

  if (classSyllabus.formative_only_chapters && classSyllabus.formative_only_chapters.length > 0) {
    const formChs: ChapterGroup["chapters"] = [];
    for (const ch of classSyllabus.formative_only_chapters) {
      flat.push(ch.name);
      subtopics[ch.name] = subtopicsByKey[`${classSyllabus.class_grade}:${ch.id}`] ?? ch.subtopics ?? [];
      chapterMetaByName[ch.name] = ch;
      formChs.push({
        name: ch.name,
        order: ch.ncert_chapter_no ?? ch.number,
        hasNcertChunks: ch.has_ncert_chunks,
        label: `${ch.name}${ch.name_hi ? ` (${ch.name_hi})` : ""}${ch.has_ncert_chunks ? "" : " (Formative · No NCERT chunks)"}`,
      });
    }
    groups.push({
      book: "formative",
      chapter_type: "formative_only",
      label: "Formative-Only Topics (CBSE 2026-27 Opt-In)",
      chapters: formChs,
    });
  }

  return {
    flat,
    groups,
    subtopics,
    mathsClass: classSyllabus,
    mathsSubtopicsByKey: subtopicsByKey,
    chapterMetaByName,
  };
}

async function fetchChaptersFromAPI(
  classLevel: string,
  subject: string,
  signal: AbortSignal,
  course?: string,
  includeFormative?: boolean,
): Promise<ChaptersFetchResult> {
  if (isSyncedMathsClass(subject, classLevel)) {
    const classNum = canonicalizeClassGrade(classLevel);
    const payload = await api.getMathsSyllabus({
      classGrade: classNum,
      course: classNum === "10" ? course || "041" : undefined,
      includeFormative: classNum === "11" ? Boolean(includeFormative) : false,
      signal,
    });
    const clsData = payload.classes?.[classNum];
    if (!clsData) throw new Error(`Missing Maths syllabus for Class ${classNum}`);
    return shapeMathsSyllabusResult(clsData, payload.subtopics_by_key || {});
  }

  const classNum = classLevel.replace(/\D/g, "") || "10";
  const url = `${backendUrl("/v1/test-generator/chapters")}?subject=${encodeURIComponent(subject)}&class_grade=${encodeURIComponent(classNum)}`;

  const res = await fetch(url, {
    signal,
    headers: { Accept: "application/json" },
  });

  if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);

  const data = await res.json();
  const flat: string[] = Array.isArray(data.chapters) ? data.chapters : [];
  const groups: ChapterGroup[] | null =
    Array.isArray(data.groups) && data.groups.length > 0 ? data.groups : null;

  if (flat.length === 0 && MOCK_CHAPTERS[subject]) {
    return { flat: MOCK_CHAPTERS[subject], groups: null };
  }

  return { flat, groups };
}

// ==================== HOOK: useChapters ====================
function useChapters(classLevel: string, subject: string, course?: string, includeFormative?: boolean) {
  const [chapters, setChapters]          = useState<string[]>([]);
  const [chapterGroups, setChapterGroups] = useState<ChapterGroup[] | null>(null);
  const [subtopicsMap, setSubtopicsMap]  = useState<Record<string, string[]>>({});
  const [mathsClass, setMathsClass]      = useState<MathsClassSyllabus | null>(null);
  const [mathsSubtopicsByKey, setMathsSubtopicsByKey] = useState<Record<string, string[]>>({});
  const [chapterMetaByName, setChapterMetaByName] = useState<Record<string, MathsChapterItem>>({});
  const [loading, setLoading]            = useState(false);
  const [error, setError]                = useState<string | null>(null);

  useEffect(() => {
    if (!classLevel || !subject) {
      setChapters([]);
      setChapterGroups(null);
      setSubtopicsMap({});
      setMathsClass(null);
      setMathsSubtopicsByKey({});
      setChapterMetaByName({});
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchChaptersFromAPI(classLevel, subject, controller.signal, course, includeFormative)
      .then((res) => {
        setChapters(res.flat);
        setChapterGroups(res.groups);
        setMathsClass(res.mathsClass ?? null);
        setMathsSubtopicsByKey(res.mathsSubtopicsByKey ?? {});
        setChapterMetaByName(res.chapterMetaByName ?? {});
        if (res.subtopics) {
          setSubtopicsMap(res.subtopics);
        } else {
          const sMap: Record<string, string[]> = {};
          res.flat.forEach((ch) => {
            if (COMMON_SUBTOPICS[ch]) sMap[ch] = COMMON_SUBTOPICS[ch];
          });
          // The backend's syllabus topics (official CBSE wording) win over the local list.
          res.groups?.forEach((g) => g.chapters.forEach((c) => {
            if (c.topics?.length) sMap[c.name] = c.topics;
          }));
          setSubtopicsMap(sMap);
        }
      })
      .catch((err: Error) => {
        if (err.name === "AbortError") return;
        console.error("Chapter fetch failed:", err.message);
        setError(err.message);
        if (isSyncedMathsClass(subject, classLevel)) {
          const classNum = canonicalizeClassGrade(classLevel);
          const fb = buildFallbackMathsPayload({
            classGrade: classNum,
            course: classNum === "10" ? course || "041" : undefined,
            includeFormative: classNum === "11" ? Boolean(includeFormative) : false,
          });
          const clsData = fb.classes[classNum];
          if (clsData) {
            const shaped = shapeMathsSyllabusResult(clsData, fb.subtopics_by_key);
            setChapters(shaped.flat);
            setChapterGroups(shaped.groups);
            setSubtopicsMap(shaped.subtopics || {});
            setMathsClass(shaped.mathsClass ?? null);
            setMathsSubtopicsByKey(shaped.mathsSubtopicsByKey ?? {});
            setChapterMetaByName(shaped.chapterMetaByName ?? {});
            return;
          }
        }
        setMathsClass(null);
        setMathsSubtopicsByKey({});
        setChapterMetaByName({});
        if (MOCK_CHAPTERS[subject]) {
          setChapters(MOCK_CHAPTERS[subject]);
          setChapterGroups(null);
        } else {
          setChapters([]);
          setChapterGroups(null);
        }
        setSubtopicsMap({});
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => { controller.abort(); };
  }, [classLevel, subject, course, includeFormative]);

  return { chapters, chapterGroups, subtopicsMap, mathsClass, mathsSubtopicsByKey, chapterMetaByName, loading, error };
}

// ==================== COMMON SUBTOPICS (helper map only) ====================
const COMMON_SUBTOPICS: Record<string, string[]> = {

  // ═══════════════════════════════════════════════════════════════════
  // BIOLOGY — Class XI (NCERT) | UPPERCASE keys (Phy/Chem convention)
  // Covers full + rationalised. Chapters marked "(removed 2025-26)" are
  // not in the latest textbook but kept here harmlessly for older ingest.
  // ═══════════════════════════════════════════════════════════════════
  "THE LIVING WORLD": ["What is living", "Diversity in the living world", "Taxonomic categories", "Nomenclature and classification", "Taxonomical aids"],
  "BIOLOGICAL CLASSIFICATION": ["Five kingdom classification", "Kingdom Monera", "Kingdom Protista", "Kingdom Fungi", "Viruses, viroids and lichens"],
  "PLANT KINGDOM": ["Algae", "Bryophytes", "Pteridophytes", "Gymnosperms", "Angiosperms", "Alternation of generations"],
  "ANIMAL KINGDOM": ["Basis of classification", "Levels of organisation", "Symmetry and body plan", "Non-chordate phyla", "Phylum Chordata and vertebrate classes"],
  "MORPHOLOGY OF FLOWERING PLANTS": ["The root", "The stem and modifications", "The leaf", "Inflorescence", "The flower", "Fruit and seed", "Floral formula and families"],
  "ANATOMY OF FLOWERING PLANTS": ["The tissues", "Tissue systems", "Anatomy of dicot and monocot root", "Anatomy of stem and leaf", "Secondary growth"],
  "STRUCTURAL ORGANISATION IN ANIMALS": ["Animal tissues", "Epithelial and connective tissue", "Muscular and neural tissue", "Earthworm", "Cockroach", "Frog"],
  "CELL: THE UNIT OF LIFE": ["Cell theory", "Prokaryotic and eukaryotic cells", "Cell membrane and cell wall", "Cell organelles", "The nucleus", "Cytoskeleton, cilia and flagella"],
  "BIOMOLECULES": ["Carbohydrates", "Proteins and amino acids", "Lipids", "Nucleic acids", "Enzymes and enzyme action", "Metabolic basis of living"],
  "CELL CYCLE AND CELL DIVISION": ["Cell cycle phases", "Mitosis", "Meiosis", "Significance of meiosis"],
  "TRANSPORT IN PLANTS": ["Means of transport", "Water potential", "Absorption of water and minerals", "Transpiration", "Phloem transport"], // (removed 2025-26)
  "MINERAL NUTRITION": ["Essential mineral elements", "Macro and micronutrients", "Mechanism of absorption", "Nitrogen metabolism"], // (removed 2025-26)
  "PHOTOSYNTHESIS IN HIGHER PLANTS": ["Site of photosynthesis", "Photosynthetic pigments", "Light reaction", "Electron transport", "C3 and C4 pathways", "Photorespiration", "Factors affecting photosynthesis"],
  "RESPIRATION IN PLANTS": ["Glycolysis", "Fermentation", "Aerobic respiration (Krebs cycle)", "Electron transport system", "Respiratory quotient", "Amphibolic pathway"],
  "PLANT GROWTH AND DEVELOPMENT": ["Phases and rate of growth", "Plant growth regulators", "Photoperiodism", "Vernalisation", "Seed dormancy"],
  "DIGESTION AND ABSORPTION": ["Digestive system and glands", "Digestion of food", "Absorption and assimilation", "Disorders of digestive system"], // (moved/removed in 2025-26)
  "BREATHING AND EXCHANGE OF GASES": ["Respiratory organs", "Mechanism of breathing", "Exchange of gases", "Transport of gases", "Regulation of respiration", "Respiratory disorders"],
  "BODY FLUIDS AND CIRCULATION": ["Blood and its composition", "Blood groups", "Lymph", "Human circulatory system", "Cardiac cycle and ECG", "Double circulation", "Disorders of circulatory system"],
  "EXCRETORY PRODUCTS AND THEIR ELIMINATION": ["Modes of excretion", "Human excretory system", "Urine formation", "Regulation of kidney function", "Role of other organs", "Disorders"],
  "LOCOMOTION AND MOVEMENT": ["Types of movement", "Muscle structure and contraction", "Skeletal system", "Joints", "Disorders of muscular and skeletal system"],
  "NEURAL CONTROL AND COORDINATION": ["Neuron and nerve impulse", "Central nervous system", "Peripheral nervous system", "Reflex action", "Sensory reception (eye and ear)"],
  "CHEMICAL COORDINATION AND INTEGRATION": ["Endocrine glands and hormones", "Hypothalamus and pituitary", "Thyroid, parathyroid and adrenal", "Pancreas and other glands", "Mechanism of hormone action"],

  // ═══════════════════════════════════════════════════════════════════
  // BIOLOGY — Class XII (NCERT) | UPPERCASE keys
  // ═══════════════════════════════════════════════════════════════════
  "REPRODUCTION IN ORGANISMS": ["Asexual reproduction", "Sexual reproduction", "Life span and reproductive events"], // (removed 2025-26)
  "SEXUAL REPRODUCTION IN FLOWERING PLANTS": ["Structure of flower", "Pre-fertilisation events", "Pollination", "Double fertilisation", "Post-fertilisation events", "Apomixis and polyembryony"],
  "HUMAN REPRODUCTION": ["Male reproductive system", "Female reproductive system", "Gametogenesis", "Menstrual cycle", "Fertilisation and implantation", "Pregnancy and parturition", "Lactation"],
  "REPRODUCTIVE HEALTH": ["Reproductive health and strategies", "Population and birth control", "Contraception", "Medical termination of pregnancy", "STDs", "Infertility and ART"],
  "PRINCIPLES OF INHERITANCE AND VARIATION": ["Mendel's laws of inheritance", "Inheritance of one and two genes", "Deviations from Mendelism", "Chromosomal theory of inheritance", "Sex determination", "Mutation", "Genetic disorders"],
  "MOLECULAR BASIS OF INHERITANCE": ["The DNA", "Search for genetic material", "DNA replication", "Transcription", "Genetic code", "Translation", "Regulation of gene expression (lac operon)", "Human Genome Project", "DNA fingerprinting"],
  "EVOLUTION": ["Origin of life", "Evidences for evolution", "Theories of evolution", "Mechanism of evolution", "Hardy-Weinberg principle", "Adaptive radiation", "Human evolution"],
  "HUMAN HEALTH AND DISEASE": ["Common diseases in humans", "Immunity", "AIDS", "Cancer", "Drugs and alcohol abuse"],
  "STRATEGIES FOR ENHANCEMENT IN FOOD PRODUCTION": ["Animal husbandry", "Plant breeding", "Single cell protein", "Tissue culture"], // (removed 2025-26)
  "MICROBES IN HUMAN WELFARE": ["Microbes in household products", "Microbes in industrial products", "Microbes in sewage treatment", "Microbes in biogas production", "Microbes as biocontrol agents", "Microbes as biofertilisers"],
  "BIOTECHNOLOGY: PRINCIPLES AND PROCESSES": ["Principles of biotechnology", "Tools of recombinant DNA technology", "Restriction enzymes and vectors", "Processes of recombinant DNA technology"],
  "BIOTECHNOLOGY AND ITS APPLICATIONS": ["Biotechnological applications in agriculture", "Applications in medicine", "Genetically modified organisms", "Gene therapy", "Molecular diagnosis", "Transgenic animals and ethical issues"],
  "ORGANISMS AND POPULATIONS": ["Organism and its environment", "Population attributes", "Population growth", "Life history variation", "Population interactions"],
  "ECOSYSTEM": ["Ecosystem structure and function", "Productivity", "Decomposition", "Energy flow", "Ecological pyramids", "Nutrient cycling", "Ecological succession"],
  "BIODIVERSITY AND CONSERVATION": ["Biodiversity and its patterns", "Importance of biodiversity", "Loss of biodiversity", "Biodiversity conservation (in-situ and ex-situ)"],
  "ENVIRONMENTAL ISSUES": ["Air pollution and control", "Water pollution and control", "Solid waste management", "Agrochemicals", "Global warming and ozone depletion", "Deforestation"], // (removed 2025-26)
  
  // ─────────── Class X Science ───────────
  "Chemical Reactions and Equations": ["Chemical reactions", "Balanced chemical equations", "Types of reactions", "Oxidation and reduction", "Corrosion and rancidity"],
  // Fallback only: the backend sends the official CBSE 2026-27 topics for each chapter. Topics CBSE does not
  // assess (electric motor, electromagnetic induction, generator, evolution, periodic classification) are left out.
  "Acids, Bases and Salts": ["Properties of acids and bases", "Indicators", "pH scale and its importance", "Sodium hydroxide, bleaching powder, baking soda, washing soda, plaster of Paris"],
  "Metals and Non-metals": ["Physical and chemical properties", "Reactivity series", "Ionic compounds", "Basic metallurgical processes", "Corrosion and prevention"],
  "Carbon and its Compounds": ["Covalent bonding", "Versatile nature of carbon", "Homologous series", "Nomenclature and functional groups", "Chemical properties of carbon compounds", "Ethanol and ethanoic acid", "Soaps and detergents"],
  "Light - Reflection and Refraction": ["Spherical mirrors and mirror formula", "Refraction and refractive index", "Spherical lenses and lens formula", "Power of a lens"],
  "The Human Eye and the Colourful World": ["Human eye and defects of vision", "Refraction through a prism", "Dispersion of light", "Scattering of light"],
  "Electricity": ["Electric current and potential difference", "Ohm's law", "Resistance and resistivity", "Resistors in series and parallel", "Heating effect of current", "Electric power"],
  "Magnetic Effects of Electric Current": ["Magnetic field and field lines", "Field due to a current-carrying conductor and solenoid", "Force on a current-carrying conductor", "Fleming's left-hand rule", "AC and DC", "Domestic electric circuits"],
  "Life Processes": ["Nutrition", "Respiration", "Transportation", "Excretion"],
  "Control and Coordination": ["Tropic movements in plants", "Plant hormones", "Nervous system", "Reflex action", "Animal hormones"],
  "How do Organisms Reproduce?": ["Asexual reproduction", "Sexual reproduction in plants", "Sexual reproduction in humans", "Reproductive health"],
  "Heredity": ["Mendel's contribution", "Inheritance of traits", "Sex determination"],
  "Our Environment": ["Ecosystem", "Food chains and webs", "Ozone depletion", "Waste management", "Biodegradable and non-biodegradable substances"],

  // ─────────── Class IX Science ───────────
  "Matter in Our Surroundings": ["States of matter", "Physical and chemical changes", "Latent heat", "Evaporation"],
  "Is Matter Around Us Pure": ["Mixtures", "Solutions", "Separation techniques", "Compounds and elements"],
  "Atoms and Molecules": ["Laws of chemical combination", "Atomic mass", "Mole concept", "Molecular mass"],
  "Structure of the Atom": ["Atomic models", "Isotopes and isobars", "Electronic configuration", "Valency"],
  "The Fundamental Unit of Life": ["Cell structure", "Organelles", "Prokaryotic vs Eukaryotic", "Cell division"],
  "Tissues": ["Plant tissues", "Animal tissues", "Meristems", "Connective tissue"],
  "Motion": ["Distance and displacement", "Velocity and acceleration", "Equations of motion", "Graphs of motion"],
  "Force and Laws of Motion": ["Newton's laws", "Inertia", "Momentum", "Conservation of momentum"],
  "Gravitation": ["Universal law", "Free fall", "Buoyancy", "Archimedes principle"],
  "Work and Energy": ["Work", "Kinetic energy", "Potential energy", "Power"],
  "Sound": ["Production of sound", "Sound propagation", "Reflection of sound", "SONAR"],

  // ─────────── Class X Civics ───────────
  "Power Sharing": ["Belgium model", "Sri Lanka model", "Forms of power sharing"],
  "Federalism": ["Union list", "State list", "Concurrent list", "Decentralisation", "Panchayati Raj"],
  "Gender Religion and Caste": ["Gender division", "Religion and politics", "Caste and politics"],
  "Political Parties": ["Functions of parties", "National parties", "State parties"],
  "Outcomes of Democracy": ["Accountability", "Economic growth", "Inequality", "Social diversity"],

  // ─────────── Accountancy ───────────
  "Introduction to Accounting": ["Meaning and objectives", "Accounting as information system", "Users of accounting", "Accounting terms"],
  "Recording of Transactions": ["Accounting equation", "Rules of debit and credit", "Journal", "Ledger posting"],
  "Ledger": ["Format of ledger", "Posting from journal", "Balancing accounts", "T-account"],
  "Trial Balance": ["Objectives", "Methods of preparation", "Errors and rectification"],
  "Bank Reconciliation Statement": ["Need and purpose", "Preparation", "Adjustments"],
  "Depreciation": ["Meaning and causes", "Methods", "Accounting treatment"],
  "Financial Statements": ["Trading account", "Profit and loss account", "Balance sheet", "Adjustments"],
  "Accounting for Partnership": ["Nature", "Partnership deed", "Profit sharing ratio", "Capital accounts"],

  // Maths Classes 10-12 subtopics are strictly keyed by (class, chapter_id) in src/lib/syllabus.ts

  // --- Physics Class 11 ---
  "GRAVITATION": ["Kepler's laws", "Universal law of gravitation", "Acceleration due to gravity", "Escape speed", "Orbital velocity"],
  "KINETIC THEORY": ["Behavior of gases", "Law of equipartition of energy", "Mean free path"],
  "LAWS OF MOTION": ["Inertia", "Newton's laws of motion", "Conservation of momentum", "Friction", "Circular motion dynamics"],
  "MECHANICAL PROPERTIES OF FLUIDS": ["Pascal's law", "Viscosity", "Bernoulli's principle", "Surface tension"],
  "MECHANICAL PROPERTIES OF SOLIDS": ["Elastic behavior", "Stress and strain", "Hooke's law", "Young's modulus"],
  "MOTION IN A PLANE": ["Scalars and vectors", "Resolution of vectors", "Projectile motion", "Uniform circular motion"],
  "MOTION IN A STRAIGHT LINE": ["Average velocity and speed", "Instantaneous velocity", "Acceleration", "Relative velocity", "Kinematic equations"],
  "OSCILLATIONS": ["Simple harmonic motion", "Energy in SHM", "Simple pendulum"],
  "SYSTEMS OF PARTICLES AND ROTATIONAL MOTION": ["Centre of mass", "Torque", "Angular momentum", "Moment of inertia", "Parallel axes theorem"],
  "THERMAL PROPERTIES OF MATTER": ["Thermal expansion", "Specific heat capacity", "Calorimetry", "Newton's law of cooling"],
  "THERMODYNAMICS": ["First law of thermodynamics", "Isothermal and adiabatic processes", "Second law of thermodynamics"],
  "UNITS AND MEASUREMENT": ["International system of units", "Significant figures", "Dimensional analysis", "Errors in measurement"],
  "WAVES": ["Transverse and longitudinal waves", "Superposition principle", "Standing waves", "Doppler effect"],
  "WORK, ENERGY AND POWER": ["Work-energy theorem", "Kinetic and potential energy", "Conservation of mechanical energy", "Collisions"],

  // --- Chemistry Class 11 (Matched to UI Dropdown) ---
  "Chemical Bonding and Molecular Structure": ["VSEPR theory", "Valence bond theory", "Hybridization", "Molecular orbital theory"],
  "Classification of Elements and Periodicity in Properties": ["Modern periodic law", "Periodic trends", "Atomic radii", "Electronegativity"],
  "Equilibrium": ["Le Chatelier's principle", "Ionization of acids and bases", "Solubility product"],
  "Some Basic Concepts of Chemistry": ["Atomic and molecular masses", "Mole concept", "Stoichiometry"],
  "Structure of Atom": ["Bohr's model", "Quantum numbers", "Electronic configuration", "Photoelectric effect"],
  "Thermodynamics": ["Internal energy", "Enthalpy", "Hess's law", "Entropy", "Gibbs energy"],
  
  // --- Physics Class 12 (Matched to UI Dropdown) ---
  "Alternating Current (AC)": ["AC voltage applied to a resistor", "LC oscillations", "LCR series circuit", "Resonance", "Transformers", "Power in AC circuits"],
  "Atoms": ["Alpha-particle scattering experiment", "Rutherford's model of atom", "Bohr model of hydrogen atom", "Hydrogen line spectra"],
  "Current Electricity": ["Ohm's law", "Drift velocity", "Resistivity and conductivity", "Kirchhoff's rules", "Wheatstone bridge", "Cells in series and parallel"],
  "Dual Nature of Radiation and Matter": ["Electron emission", "Photoelectric effect", "Einstein's photoelectric equation", "Experimental study of photoelectric effect", "de Broglie hypothesis"],
  "Electric Charges and Fields": ["Coulomb's law", "Electric field lines", "Electric dipole", "Electric flux", "Gauss's law and its applications"],
  "Electromagnetic Induction (EMI)": ["Magnetic flux", "Faraday's law of induction", "Lenz's law", "Motional electromotive force", "Self-induction and mutual induction"],
  "Electromagnetic Waves (EM Waves)": ["Displacement current", "Electromagnetic spectrum (Radio, Micro, IR, Visible, UV, X-ray, Gamma)", "Characteristics of EM waves"],
  "Electrostatic Potential and Capacitance": ["Electrostatic potential", "Potential energy of a dipole", "Capacitors and capacitance", "Dielectrics and polarization", "Energy stored in a capacitor"],
  "Magnetism and Matter": ["The bar magnet", "Magnetic field lines", "Earth's magnetic field", "Magnetic properties of materials (Dia-, Para-, Ferro-magnetism)"],
  "Moving Charges and Magnetism": ["Biot-Savart law", "Ampere's circuital law", "Force on a moving charge in a magnetic field", "Cyclotron", "Moving coil galvanometer"],
  "Nuclei": ["Composition and size of nucleus", "Mass-energy equivalence", "Nuclear binding energy", "Nuclear fission and fusion"],
  "Ray Optics and Optical Instruments": ["Reflection by spherical mirrors", "Refraction and total internal reflection", "Refraction at spherical surfaces and by lenses", "Power of a lens", "Microscopes and astronomical telescopes"],
  "Semiconductor Electronics Materials, Devices and Simple Circuits": ["Energy bands in solids", "Intrinsic and extrinsic semiconductors", "p-n junction diode", "Diode as a rectifier", "LED, photodiode, and solar cell"],
  "Wave Optics": ["Huygens principle", "Refraction and reflection of plane waves", "Coherent and incoherent addition of waves", "Interference of light waves and Young's double slit experiment", "Diffraction"],

  // --- Chemistry Class 12 (Matched to UI Dropdown) ---
  "Alcohols, Phenols and Ethers": ["Nomenclature and structures", "Mechanism of dehydration of alcohols", "Electrophilic aromatic substitution of phenols", "Preparation and reactions of ethers"],
  "Aldehydes, Ketones and Carboxylic Acids": ["Nomenclature and carbonyl group structure", "Nucleophilic addition reactions", "Aldol condensation", "Cannizzaro reaction", "Acidity of carboxylic acids"],
  "Amines": ["Structure and classification", "Basic character of amines", "Gabriel phthalimide synthesis", "Hoffmann bromamide degradation reaction", "Diazonium salts"],
  "Biomolecules": ["Classification of carbohydrates (Glucose and Fructose)", "Structure of proteins (Amino acids, Peptide bond)", "Denaturation of proteins", "Vitamins", "Nucleic acids (DNA and RNA)"],
  "Chemical Kinetics": ["Rate of a chemical reaction", "Factors affecting rate of reaction", "Integrated rate equations (Zero and First order)", "Half-life of a reaction", "Arrhenius equation"],
  "Coordination Compounds": ["Werner's theory", "Nomenclature of coordination compounds", "Isomerism in coordination compounds", "Valence Bond Theory (VBT)", "Crystal Field Theory (CFT)"],
  "Electrochemistry": ["Galvanic cells", "Nernst equation", "Conductance in electrolytic solutions", "Kohlrausch's law", "Electrolysis", "Batteries and fuel cells", "Corrosion"],
  "Haloalkanes and Haloarenes": ["Nomenclature and nature of C-X bond", "Mechanisms of substitution reactions (SN1 and SN2)", "Polyhalogen compounds", "Electrophilic substitution in haloarenes"],
  "Solutions": ["Types of solutions", "Expressing concentration of solutions", "Solubility (Henry's law)", "Raoult's law and ideal/non-ideal solutions", "Colligative properties", "Abnormal molar mass (Van 't Hoff factor)"],
  "The d- and f-Block Elements": ["Electronic configurations and general trends", "Lanthanoid contraction", "Properties of transition metals (Catalytic, Magnetic, Interstitial)", "Preparation and properties of KMnO4 and K2Cr2O7"],

  // --- Biology Class 11 (Matched to UI Dropdown) ---
  "Anatomy of Flowering Plants": ["Tissues", "Tissue system", "Anatomy of dicotyledonous and monocotyledonous plants", "Secondary growth"],
  "Animal Kingdom": ["Basis of classification", "Classification of animals (Non-chordates to Chordates)"],
  "Biological Classification": ["Kingdom Monera", "Kingdom Protista", "Kingdom Fungi", "Kingdom Plantae", "Kingdom Animalia", "Viruses, Viroids and Lichens"],
  "Biomolecule": ["How to analyze chemical composition?", "Primary and secondary metabolites", "Biomacromolecules", "Proteins", "Polysaccharides", "Nucleic acids", "Structure of proteins", "Nature of bond linking monomers in a polymer", "Dynamic state of body constituents", "Metabolic basis for living", "The living state", "Enzymes"],
  "Breathing and Exchange of Gases": ["Respiratory organs", "Mechanism of breathing", "Exchange of gases", "Transport of gases", "Regulation of respiration", "Disorders of respiratory system"],
  "Cell Cycle and Cell Division": ["Cell cycle", "Mitosis", "Meiosis", "Significance of mitosis and meiosis"],
  "Cell The Unit of Life": ["What is a cell?", "Cell theory", "An overview of cell", "Prokaryotic cells", "Eukaryotic cells"],
  "Chemical Coordination and Integration": ["Endocrine glands and hormones", "Human endocrine system", "Hormones of heart, kidney and gastrointestinal tract", "Mechanism of hormone action"],
  "Excretory Products and their Elimination": ["Human excretory system", "Urine formation", "Function of the tubules", "Mechanism of concentration of the filtrate", "Regulation of kidney function", "Micturition", "Role of other organs in excretion", "Disorders of the excretory system"],
  "Morphology of Flowering Plants": ["The root", "The stem", "The leaf", "The inflorescence", "The flower", "The fruit", "The seed", "Semi-technical description of a typical flowering plant", "Description of some important families"],
  "Neural Control and Coordination": ["Neural system", "Human neural system", "Neuron as structural and functional unit of neural system", "Central neural system", "Reflex action and reflex arc", "Sensory reception and processing"],
  "Photosynthesis in Higher Plants": ["What do we know?", "Early experiments", "Where does photosynthesis take place?", "How many pigments are involved in photosynthesis?", "What is light reaction?", "The electron transport", "Where are the ATP and NADPH used?", "The C4 pathway", "Photorespiration", "Factors affecting photosynthesis"],
  "Plant Growth and Development": ["Growth", "Differentiation, dedifferentiation and redifferentiation", "Development", "Plant growth regulators", "Photoperiodism", "Vernalization"],
  "Plant Kingdom": ["Algae", "Bryophytes", "Pteridophytes", "Gymnosperms", "Angiosperms", "Plant life cycles and alternation of generations"],
  "Respiration in Plants": ["Do plants breathe?", "Glycolysis", "Fermentation", "Aerobic respiration", "The respiratory balance sheet", "Amphibolic pathway", "Respiratory quotient"],
  "Structural Organisation in Animals": ["Animal tissues", "Organ and organ system", "Earthworm", "Cockroach", "Frogs"],
  "The Living World": ["What is 'living'?", "Diversity in the living world", "Taxonomic categories", "Taxonomical aids"],

  // --- Chemistry Class 12 / Duplicates (Matched to UI Dropdown Variations) ---
  "Chemical Coordination": ["Coordination entity", "Central atom/ion", "Ligands", "Coordination number", "Coordination polyhedron", "Homoleptic and heteroleptic complexes"],
  "The d and f block elements": ["General properties of d-block elements", "Lanthanoids", "Actinoids"],
  "Aldehydes, Ketones and Carboxylic acids": ["Nomenclature and carbonyl group structure", "Nucleophilic addition reactions", "Aldol condensation", "Cannizzaro reaction", "Acidity of carboxylic acids"],

  // --- Biology Class 12 (Matched to UI Dropdown) ---
  "Biodiversity and Conservation": ["Biodiversity", "Patterns of biodiversity", "Loss of biodiversity", "Biodiversity conservation"],
  "Biotechnology Principles and Processes": ["Principles of biotechnology", "Tools of recombinant DNA technology", "Processes of recombinant DNA technology"],
  "Biotechnology and its Applications": ["Biotechnological applications in agriculture", "Biotechnological applications in medicine", "Transgenic animals", "Ethical issues"],
  "Evolution": ["Origin of life", "Evolution of life forms - a theory", "What are the evidences for evolution?", "What is adaptive radiation?", "Biological evolution", "Mechanism of evolution", "Hardy-Weinberg principle", "A brief account of evolution", "Origin and evolution of man"],
  "Human Health and Disease": ["Common diseases in humans", "Immunity", "AIDS", "Cancer", "Drugs and alcohol abuse"],
  "Microbes in Human Welfare": ["Microbes in household products", "Microbes in industrial products", "Microbes in sewage treatment", "Microbes in production of biogas", "Microbes as biocontrol agents", "Microbes as biofertilizers"],
  "Molecular Basis of Inheritance": ["The DNA", "The search for genetic material", "RNA world", "Replication", "Transcription", "Genetic code", "Translation", "Regulation of gene expression", "Human genome project", "DNA fingerprinting"],
  "Organisms and Populations": ["Organism and its environment", "Populations (Attributes, Growth, Growth models)", "Population interactions (Predation, Competition, Parasitism, Mutualism)"],
  "Principles of Inheritance and Variation": ["Mendel's laws of inheritance", "Inheritance of one gene", "Inheritance of two genes", "Sex determination", "Mutation", "Genetic disorders"],
  "Reproductive Health": ["Reproductive health - problems and strategies", "Population explosion and birth control", "Medical termination of pregnancy (MTP)", "Sexually transmitted diseases (STDs)", "Infertility"],
  "Sexual Reproduction in Flowering Plants": ["Flower - a fascinating organ of angiosperms", "Pre-fertilization: structures and events", "Double fertilization", "Post-fertilization: structures and events", "Apomixis and polyembryony"],
  
};


// ==================== QUESTION TYPE CONFIG ====================
const QUESTION_FORMATS = [
  { value: "MCQ",              label: "MCQ",              icon: ListChecks,     color: "bg-gray-800 text-white" },
  { value: "Short",            label: "Short",            icon: AlignLeft,      color: "bg-blue-600 text-white" },
  { value: "Long",             label: "Long",             icon: FileText,       color: "bg-purple-600 text-white" },
  { value: "Assertion-Reason", label: "Assertion-Reason", icon: HelpCircle,     color: "bg-indigo-600 text-white" },
  { value: "Case-Study",       label: "Case-Study",       icon: Layers,         color: "bg-teal-600 text-white" },
  { value: "Essay",            label: "Essay",            icon: ArrowLeftRight, color: "bg-amber-600 text-white" },
];

const ACCOUNTANCY_FORMATS = [
  { value: "JournalEntry", label: "Journal",   icon: FileText,   color: "bg-emerald-600 text-white" },
  { value: "Ledger",       label: "Ledger",    icon: BookOpen,   color: "bg-teal-600 text-white" },
  { value: "TrialBalance", label: "Trial Bal", icon: ListChecks, color: "bg-cyan-600 text-white" },
];

const ACCOUNTANCY_SUBJECTS_FE = ["Accountancy", "Accounts", "Accounting"];

// ==================== UUID GENERATOR ====================
const generateUUID = (): string => {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
};

function getRowSubtopics(
  classLevel: string,
  subject: string,
  currentTopic: string,
  subtopicsMap: Record<string, string[]>,
  mathsSyllabusClass?: MathsClassSyllabus | null,
  mathsSubtopicsByKey?: Record<string, string[]>,
): string[] {
  if (!currentTopic) return [];
  if (isSyncedMathsClass(subject, classLevel)) {
    if (mathsSyllabusClass) {
      const scoped = getSubtopicsForMathsChapter(mathsSyllabusClass, currentTopic, mathsSubtopicsByKey);
      if (scoped.length > 0) return scoped;
    }
    return subtopicsMap[currentTopic] || [];
  }
  return subtopicsMap[currentTopic] || COMMON_SUBTOPICS[currentTopic] || [];
}

// ==================== CHAPTER OPTIONS RENDERER ====================
function renderChapterOptions(
  chapterGroups: ChapterGroup[] | null,
  flatChapters: string[],
): React.ReactNode {
  if (chapterGroups && chapterGroups.length > 0) {
    return chapterGroups.map((group) => (
      <optgroup key={`${group.book || "x"}-${group.chapter_type || "x"}`} label={group.label}>
        {group.chapters.map((ch) => (
          <option key={ch.name} value={ch.name}>{ch.label || ch.name}</option>
        ))}
      </optgroup>
    ));
  }
  return flatChapters.map((topic) => (
    <option key={topic} value={topic}>{topic}</option>
  ));
}

// ==================== FORMAT SELECTOR ====================
const FormatSelector = memo(({ index, subject }: { index: number; subject: string }) => {
  const { watch, setValue } = useFormContext();
  const currentFormat = watch(`simpleData.${index}.format`) || "MCQ";
  const isAccountancy  = ACCOUNTANCY_SUBJECTS_FE.includes(subject);
  const visibleFormats = isAccountancy ? [...QUESTION_FORMATS, ...ACCOUNTANCY_FORMATS] : QUESTION_FORMATS;

  useEffect(() => {
    const accValues = ACCOUNTANCY_FORMATS.map((f) => f.value);
    if (!isAccountancy && accValues.includes(currentFormat)) {
      setValue(`simpleData.${index}.format`, "MCQ");
    }
  }, [isAccountancy, currentFormat, index, setValue]);

  return (
    <div role="group" aria-label={`Section ${index + 1} question type`} className="flex gap-1.5 flex-wrap">
      {visibleFormats.map((fmt) => {
        const isActive = currentFormat === fmt.value;
        const Icon = fmt.icon;
        return (
          <button
            key={fmt.value}
            type="button"
            aria-pressed={isActive}
            onClick={() => setValue(`simpleData.${index}.format`, fmt.value)}
            className={`min-h-[36px] px-3 py-2 text-[11px] font-bold rounded-lg flex items-center gap-1.5 transition-all border ${
              isActive ? `${fmt.color} border-transparent shadow-sm` : "bg-white text-gray-500 border-[#E5E7EB]"
            }`}
            style={{ WebkitTapHighlightColor: "transparent", touchAction: "manipulation" }}
          >
            <Icon size={11} /> {fmt.label}
          </button>
        );
      })}
    </div>
  );
});
FormatSelector.displayName = "FormatSelector";

// ═══════════════════════════════════════════════════════════════════════
// MOBILE: Card Row
// ═══════════════════════════════════════════════════════════════════════
const MobileCard = memo(({
  index, field, availableTopics, chapterGroups, subtopicsMap, chaptersLoading, remove, isCbseMode,
  mathsSyllabusClass, mathsSubtopicsByKey, chapterMetaByName,
}: RowProps) => {
  const { control, watch, setValue } = useFormContext<FormValues>();
  const uid = React.useId();

  // Read-only derivations (for subtopic options + disabled logic).
  // NOTE: every <select> binding is via <Controller> below — NOT this watch —
  // which is what stops the mobile snap-back.
  const currentTopic = watch(`simpleData.${index}.topic`) ?? "";
  const subject      = watch("subject") ?? "";
  const classGrade   = watch("classGrade") ?? "";
  const isAssignment = watch("documentType") === "assignment";
  const subOptions   = getRowSubtopics(classGrade, subject, currentTopic, subtopicsMap, mathsSyllabusClass, mathsSubtopicsByKey);
  const selectedMeta = chapterMetaByName?.[currentTopic];

  const inputClass = "w-full min-h-[44px] bg-white border border-[#E5E7EB] rounded-xl px-3 py-2.5 text-sm font-semibold text-[#111827] outline-none focus:border-gray-500 focus:ring-2 focus:ring-gray-400/10 transition-all appearance-none";
  const labelClass = "text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1.5 block";

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ type: "spring", stiffness: 200, damping: 24 }}
      layout
      className="bg-white rounded-2xl border border-[#E5E7EB] p-4 space-y-3.5 shadow-sm"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-gray-100">
        <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider bg-gray-100 px-2.5 py-1 rounded-full">
          Section {index + 1}
        </span>
        <button
          type="button"
          onClick={() => remove(index)}
          aria-label={`Remove section ${index + 1}`}
          className="min-w-[36px] min-h-[36px] p-2 rounded-full text-gray-400 active:bg-red-50 active:text-red-500 transition-colors"
          style={{ WebkitTapHighlightColor: "transparent", touchAction: "manipulation" }}
        >
          <Trash2 size={16} />
        </button>
      </div>

      {/* ✅ v8: Chapter — Controller (no snap-back on mobile) */}
      <div>
        <label htmlFor={`${uid}-chapter`} className={labelClass}>Chapter</label>
        <div className="relative">
          <Controller
            name={`simpleData.${index}.topic`}
            control={control}
            render={({ field: f }) => (
              <select
                id={`${uid}-chapter`}
                value={f.value ?? ""}
                onChange={(e) => {
                  f.onChange(e.target.value);
                  // chapter badla → us row ka subtopic clear
                  setValue(`simpleData.${index}.subtopic`, "", { shouldDirty: true });
                }}
                onBlur={f.onBlur}
                disabled={chaptersLoading || availableTopics.length === 0}
                className={`${inputClass} pr-9 disabled:opacity-60`}
              >
                <option value="">
                  {chaptersLoading ? "Loading chapters..." : availableTopics.length === 0 ? "No chapters available" : "Select a chapter..."}
                </option>
                {renderChapterOptions(chapterGroups, availableTopics)}
              </select>
            )}
          />
          {chaptersLoading ? (
            <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-gray-400" />
          ) : (
            <ChevronDown size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
          )}
        </div>
      </div>

      {/* ✅ v8: Subtopic — Controller */}
      <div>
        <label htmlFor={`${uid}-subtopic`} className={labelClass}>Subtopic (optional)</label>
        <Controller
          name={`simpleData.${index}.subtopic`}
          control={control}
          render={({ field: f }) => (
            <select
              id={`${uid}-subtopic`}
              value={f.value ?? ""}
              onChange={(e) => f.onChange(e.target.value)}
              onBlur={f.onBlur}
              disabled={!currentTopic || subOptions.length === 0}
              className={`${inputClass} disabled:opacity-60 disabled:bg-gray-50`}
            >
              <option value="">
                {!currentTopic ? "Select a chapter first" : subOptions.length === 0 ? "No subtopics available" : "Select subtopic..."}
              </option>
              {subOptions.map((sub) => <option key={sub} value={sub}>{sub}</option>)}
            </select>
          )}
        />
        {selectedMeta && !selectedMeta.has_ncert_chunks && (
          <p role="status" className="mt-1.5 text-[11px] font-medium text-amber-700">
            No indexed NCERT chunks for this chapter — generation will warn and fall back only within the same unit.
          </p>
        )}
      </div>

      {isCbseMode ? (
        <div className="py-2.5 px-3 bg-blue-50/70 border border-blue-100 rounded-xl flex items-center justify-between text-xs text-blue-700">
          <div className="flex items-center gap-1.5">
            <Sparkles size={14} className="text-blue-500" />
            <span className="font-semibold">CBSE Pattern Distribution</span>
          </div>
          <span className="text-[10px] bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-bold">Auto (Sec A–E)</span>
        </div>
      ) : (
        <>
          {/* ✅ v9: Quantity + Marks — Controller (no snap-back on mobile) */}
          <div className={`grid ${isAssignment ? "grid-cols-1" : "grid-cols-2"} gap-3`}>
            <div>
              <label htmlFor={`${uid}-quantity`} className={labelClass}>Quantity</label>
              <Controller
                name={`simpleData.${index}.quantity`}
                control={control}
                render={({ field: f }) => (
                  <select
                    id={`${uid}-quantity`}
                    value={f.value ?? 5}
                    onChange={(e) => f.onChange(Number(e.target.value))}
                    onBlur={f.onBlur}
                    className={inputClass}
                  >
                    {[1,2,3,4,5,6,7,8,9,10,15,20].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                )}
              />
            </div>
            {!isAssignment && (
              <div>
                <label htmlFor={`${uid}-marks`} className={labelClass}>Marks each</label>
                <Controller
                  name={`simpleData.${index}.marks`}
                  control={control}
                  render={({ field: f }) => (
                    <select
                      id={`${uid}-marks`}
                      value={f.value ?? 1}
                      onChange={(e) => f.onChange(Number(e.target.value))}
                      onBlur={f.onBlur}
                      className={inputClass}
                    >
                      {[1,2,3,4,5,6,7,8,9,10].map((n) => <option key={n} value={n}>{n} marks</option>)}
                    </select>
                  )}
                />
              </div>
            )}
          </div>

          {/* ✅ v9: Difficulty — Controller */}
          <div>
            <label htmlFor={`${uid}-difficulty`} className={labelClass}>Difficulty</label>
            <Controller
              name={`simpleData.${index}.difficulty`}
              control={control}
              render={({ field: f }) => (
                <select
                  id={`${uid}-difficulty`}
                  value={f.value ?? "Medium"}
                  onChange={(e) => f.onChange(e.target.value)}
                  onBlur={f.onBlur}
                  className={inputClass}
                >
                  <option value="Easy">Easy</option>
                  <option value="Medium">Medium</option>
                  <option value="Hard">Hard</option>
                  <option value="Mixed">Mixed</option>
                </select>
              )}
            />
          </div>

          {/* Format */}
          <div>
            <span className={labelClass}>Question Type</span>
            <FormatSelector index={index} subject={subject} />
          </div>
        </>
      )}
    </motion.div>
  );
});
MobileCard.displayName = "MobileCard";

// ═══════════════════════════════════════════════════════════════════════
// DESKTOP: Table Row
// ═══════════════════════════════════════════════════════════════════════
const TableRow = memo(forwardRef<HTMLTableRowElement, RowProps>(({
  index, field, availableTopics, chapterGroups, subtopicsMap, chaptersLoading, remove, isCbseMode,
  mathsSyllabusClass, mathsSubtopicsByKey, chapterMetaByName,
}, ref) => {
  const { control, watch, setValue } = useFormContext<FormValues>();

  const currentTopic = watch(`simpleData.${index}.topic`) ?? "";
  const subject      = watch("subject") ?? "";
  const classGrade   = watch("classGrade") ?? "";
  const isAssignment = watch("documentType") === "assignment";
  const subOptions   = getRowSubtopics(classGrade, subject, currentTopic, subtopicsMap, mathsSyllabusClass, mathsSubtopicsByKey);
  const selectedMeta = chapterMetaByName?.[currentTopic];

  return (
    <motion.tr
      ref={ref}
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20, transition: { duration: 0.2 } }}
      transition={{ type: "spring", stiffness: 120 }}
      className="group hover:bg-[#F9FAFB] transition-colors"
      layout
    >
      <td className="py-3 px-6 text-center">
        <GripVertical size={16} className="text-gray-300 cursor-grab hover:text-gray-600 transition-colors" />
      </td>

      <td className="py-3 px-4">
        <div className="flex flex-col gap-2">

          {/* ✅ v8: Chapter — Controller */}
          <div className="relative">
            <Controller
              name={`simpleData.${index}.topic`}
              control={control}
              render={({ field: f }) => (
                <select
                  aria-label={`Section ${index + 1} chapter`}
                  value={f.value ?? ""}
                  onChange={(e) => {
                    f.onChange(e.target.value);
                    setValue(`simpleData.${index}.subtopic`, "", { shouldDirty: true });
                  }}
                  onBlur={f.onBlur}
                  className="w-full bg-transparent text-sm font-bold text-[#111827] outline-none border-b border-dashed border-gray-300 focus:border-gray-500 py-1 cursor-pointer appearance-none hover:text-gray-600 disabled:opacity-50"
                  disabled={chaptersLoading || availableTopics.length === 0}
                >
                  <option value="">
                    {chaptersLoading ? "Loading chapters..." : availableTopics.length === 0 ? "No chapters available" : "Select Chapter/Topic..."}
                  </option>
                  {renderChapterOptions(chapterGroups, availableTopics)}
                </select>
              )}
            />
            {chaptersLoading && <Loader2 size={14} className="absolute right-2 top-2 animate-spin text-gray-400" />}
          </div>

          {/* ✅ v8: Subtopic — Controller */}
          <div className="flex items-center gap-2">
            <div className="w-1.5 h-1.5 rounded-full bg-[#E5E7EB] group-hover:bg-gray-400 transition-colors" />
            <Controller
              name={`simpleData.${index}.subtopic`}
              control={control}
              render={({ field: f }) => (
                <select
                  aria-label={`Section ${index + 1} subtopic (optional)`}
                  value={f.value ?? ""}
                  onChange={(e) => f.onChange(e.target.value)}
                  onBlur={f.onBlur}
                  className="w-full bg-transparent text-xs font-semibold text-gray-500 outline-none cursor-pointer disabled:opacity-50 hover:text-gray-700 appearance-none"
                  disabled={!currentTopic || subOptions.length === 0}
                >
                  <option value="">
                    {!currentTopic ? "Select Subtopic (Optional)..." : subOptions.length === 0 ? "No subtopics available" : "Select Subtopic (Optional)..."}
                  </option>
                  {subOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              )}
            />
          </div>
          {selectedMeta && !selectedMeta.has_ncert_chunks && (
            <p role="status" className="text-[11px] font-medium text-amber-700">
              No indexed NCERT chunks for this chapter — generation will warn rather than fabricate.
            </p>
          )}
        </div>
      </td>

      {isCbseMode ? (
        <td colSpan={4} className="py-3 px-4 text-center">
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-50 text-blue-700 text-xs font-semibold border border-blue-100">
            <Sparkles size={13} className="text-blue-500" />
            <span>Auto-distributed into Sections A–E (38 Qs, 80 Marks)</span>
          </div>
        </td>
      ) : (
        <>
          {/* ✅ v9: Quantity — Controller */}
          <td className="py-3 px-4 text-center">
            <Controller
              name={`simpleData.${index}.quantity`}
              control={control}
              render={({ field: f }) => (
                <select
                  aria-label={`Section ${index + 1} quantity`}
                  value={f.value ?? 5}
                  onChange={(e) => f.onChange(Number(e.target.value))}
                  onBlur={f.onBlur}
                  className="w-16 bg-[#F3F4F6] border-none rounded-xl py-2 text-center text-xs font-bold text-[#111827] focus:ring-2 focus:ring-gray-400/20 outline-none appearance-none"
                >
                  {[1,2,3,4,5,6,7,8,9,10,15,20].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              )}
            />
          </td>

          {/* ✅ v9: Marks — Controller (hidden in Assignment mode; state preserved) */}
          {!isAssignment && (
            <td className="py-3 px-4 text-center">
              <Controller
                name={`simpleData.${index}.marks`}
                control={control}
                render={({ field: f }) => (
                  <select
                    aria-label={`Section ${index + 1} marks each`}
                    value={f.value ?? 1}
                    onChange={(e) => f.onChange(Number(e.target.value))}
                    onBlur={f.onBlur}
                    className="w-16 bg-[#F3F4F6] border-none rounded-xl py-2 text-center text-xs font-bold text-[#111827] focus:ring-2 focus:ring-gray-400/20 outline-none appearance-none"
                  >
                    {[1,2,3,4,5,6,7,8,9,10].map((n) => <option key={n} value={n}>{n}m</option>)}
                  </select>
                )}
              />
            </td>
          )}

          {/* ✅ v9: Difficulty — Controller */}
          <td className="py-3 px-4">
            <Controller
              name={`simpleData.${index}.difficulty`}
              control={control}
              render={({ field: f }) => (
                <select
                  aria-label={`Section ${index + 1} difficulty`}
                  value={f.value ?? "Medium"}
                  onChange={(e) => f.onChange(e.target.value)}
                  onBlur={f.onBlur}
                  className="w-full bg-white border border-[#E5E7EB] text-xs font-bold text-gray-600 rounded-xl py-2 px-3 outline-none cursor-pointer hover:border-gray-400 transition-colors shadow-sm appearance-none"
                >
                  <option value="Easy">Easy</option>
                  <option value="Medium">Medium</option>
                  <option value="Hard">Hard</option>
                  <option value="Mixed">Mixed</option>
                </select>
              )}
            />
          </td>

          <td className="py-3 px-4">
            <FormatSelector index={index} subject={subject} />
          </td>
        </>
      )}

      <td className="py-3 px-4 text-center">
        <motion.button
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.9 }}
          type="button"
          onClick={() => remove(index)}
          aria-label={`Remove section ${index + 1}`}
          className="p-2 rounded-full bg-white border border-transparent hover:border-red-100 hover:bg-red-50 text-gray-300 hover:text-red-500 transition-all shadow-sm"
        >
          <Trash2 size={16} />
        </motion.button>
      </td>
    </motion.tr>
  );
}));
TableRow.displayName = "TableRow";

// One layout in the DOM at a time. Both used to render (one hidden by CSS), so every row's long chapter list
// was built twice. Same switch point as before: Tailwind `sm` (640px). Read on the first render, so phones
// don't flash the table first.
const WIDE_QUERY = "(min-width: 640px)";
function useIsWide() {
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia(WIDE_QUERY).matches);
  useEffect(() => {
    const mql = window.matchMedia(WIDE_QUERY);
    const onChange = () => setWide(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return wide;
}

// ==================== SIMPLE MODE VIEW ====================
const SimpleModeView: React.FC<{ isCbseMode?: boolean }> = ({ isCbseMode = false }) => {
  const { control, watch, setValue: setFormValue } = useFormContext<FormValues>();
  const { fields, append, remove } = useFieldArray({ control, name: "simpleData" });
  const isWide = useIsWide();

  const classLevel       = watch("classGrade") ?? "";
  const currentSubject   = watch("subject") ?? "";
  const course           = watch("course") ?? "041";
  const includeFormative = Boolean(watch("includeFormative"));
  const isAssignmentMode = watch("documentType") === "assignment";

  const {
    chapters: apiChapters,
    chapterGroups: apiChapterGroups,
    subtopicsMap,
    mathsClass,
    mathsSubtopicsByKey,
    chapterMetaByName,
    loading: chaptersLoading,
    error: chaptersError,
  } = useChapters(classLevel, currentSubject, course, includeFormative);

  const isEnglish = currentSubject?.toLowerCase() === "english";

  const finalChapters = React.useMemo(() => {
    if (!isEnglish) return apiChapters;
    return [...apiChapters, "Writing Skills", "Grammar"];
  }, [apiChapters, isEnglish]);

  const finalChapterGroups = React.useMemo(() => {
    if (!isEnglish) return apiChapterGroups;
    const base: ChapterGroup[] = apiChapterGroups ? [...apiChapterGroups] : [];
    if (base.length === 0 && apiChapters.length > 0) {
      base.push({
        book: "literature", chapter_type: "all", label: "Literature Chapters",
        chapters: apiChapters.map((n, i) => ({ name: n, order: i + 1 })),
      });
    }
    base.push({
      book: "writing_grammar", chapter_type: "skills", label: "Writing & Grammar",
      chapters: [{ name: "Writing Skills", order: 1 }, { name: "Grammar", order: 2 }],
    });
    return base;
  }, [apiChapterGroups, apiChapters, isEnglish]);

  const prevKeyRef   = useRef<string>("");
  const fieldsLenRef = useRef(fields.length);
  useEffect(() => { fieldsLenRef.current = fields.length; }, [fields.length]);

  useEffect(() => {
    if (!classLevel || !currentSubject) return;

    const newKey = `${classLevel}-${currentSubject}`;

    if (prevKeyRef.current && prevKeyRef.current !== newKey) {
      const len = fieldsLenRef.current;
      for (let idx = 0; idx < len; idx++) {
        setFormValue(`simpleData.${idx}.topic`   as any, "");
        setFormValue(`simpleData.${idx}.subtopic` as any, "");
      }
    }

    prevKeyRef.current = newKey;
  }, [classLevel, currentSubject, setFormValue]);

  useEffect(() => {
    if (!isSyncedMathsClass(currentSubject, classLevel)) return;
    if (chaptersLoading || apiChapters.length === 0) return;
    const allowed = new Set(apiChapters);
    const len = fieldsLenRef.current;
    for (let idx = 0; idx < len; idx++) {
      const curTopic = watch(`simpleData.${idx}.topic`);
      if (curTopic && !allowed.has(curTopic) && !resolveMathsChapterInSyllabus(mathsClass, curTopic)) {
        setFormValue(`simpleData.${idx}.topic` as any, "");
        setFormValue(`simpleData.${idx}.subtopic` as any, "");
      }
    }
  }, [includeFormative, apiChapters, chaptersLoading, classLevel, currentSubject, mathsClass, setFormValue, watch]);

  const handleAddRow = useCallback(() => {
    append({ id: generateUUID(), topic: "", quantity: 5, marks: 1, difficulty: "Medium", format: "MCQ" });
  }, [append]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="bg-white rounded-2xl sm:rounded-[24px] shadow-[0_4px_20px_rgba(0,0,0,0.03)] sm:shadow-[0_8px_30px_rgba(0,0,0,0.04)] border border-white/50"
    >
      {/* Context Banner */}
      <div className="px-4 sm:px-6 py-3 bg-blue-50 border-b border-blue-100 rounded-t-2xl sm:rounded-t-[22px]">
        <div className="flex items-center gap-2 text-xs sm:text-sm text-blue-800">
          <BookOpen size={14} className="flex-shrink-0" />
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap min-w-0">
            {classLevel && <span className="truncate"><span className="font-semibold">Class:</span> {classLevel}</span>}
            <span className="truncate"><span className="font-semibold">Subject:</span> {currentSubject || "Not selected"}</span>
            {finalChapters.length > 0 && (
              <span className="text-[10px] sm:text-xs text-blue-600">
                ({finalChapters.length} chapters{finalChapterGroups && finalChapterGroups.length > 0 ? `, ${finalChapterGroups.length} groups` : ""})
              </span>
            )}
            {chaptersError && <span className="text-[10px] sm:text-xs text-amber-600">(using fallback)</span>}
          </div>
        </div>
      </div>

      {/* Empty — no selection */}
      {(!classLevel || !currentSubject) && (
        <div className="py-10 sm:py-12 text-center text-gray-400 px-4">
          <BookOpen size={32} className="mx-auto mb-3 opacity-50" />
          <p className="font-semibold text-sm sm:text-base">Select a Class and Subject above</p>
          <p className="text-xs mt-1">Chapters will load automatically</p>
        </div>
      )}

      {/* Loading */}
      {classLevel && currentSubject && chaptersLoading && (
        <div className="py-10 sm:py-12 text-center px-4">
          <Loader2 size={32} className="mx-auto mb-3 animate-spin text-blue-500" />
          <p className="font-semibold text-sm">Loading chapters...</p>
        </div>
      )}

      {/* No chapters */}
      {classLevel && currentSubject && !chaptersLoading && finalChapters.length === 0 && (
        <div className="py-8 sm:py-10 text-center px-4 bg-amber-50/50 border-b border-amber-100">
          <AlertCircle size={28} className="mx-auto mb-3 text-amber-500" />
          <p className="font-bold text-sm text-amber-900">No chapters for {currentSubject} · {classLevel}</p>
          <p className="text-xs mt-1.5 text-amber-700">Try another subject or class.</p>
        </div>
      )}

      {/* Main content */}
      {classLevel && currentSubject && finalChapters.length > 0 && (
        <>
          {/* MOBILE */}
          {!isWide && (
          <div className="p-3 space-y-3">
            <AnimatePresence>
              {fields.map((field, index) => (
                <MobileCard
                  key={field.id}
                  index={index}
                  field={field}
                  availableTopics={finalChapters}
                  chapterGroups={finalChapterGroups}
                  subtopicsMap={subtopicsMap}
                  chaptersLoading={chaptersLoading}
                  remove={remove}
                  isCbseMode={isCbseMode}
                  mathsSyllabusClass={mathsClass}
                  mathsSubtopicsByKey={mathsSubtopicsByKey}
                  chapterMetaByName={chapterMetaByName}
                />
              ))}
            </AnimatePresence>
          </div>
          )}

          {/* DESKTOP */}
          {isWide && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <caption className="sr-only">Test configuration table</caption>
              <thead>
                {isCbseMode ? (
                  <tr className="text-[10px] font-bold text-gray-400 uppercase tracking-wider border-b border-[#F3F4F6]">
                    <th className="py-4 px-6 w-12 text-center" />
                    <th className="py-4 px-4">Chapter & Topics</th>
                    <th colSpan={4} className="py-4 px-4 text-center">Question Distribution</th>
                    <th className="py-4 px-4 w-12 text-center" />
                  </tr>
                ) : (
                  <tr className="text-[10px] font-bold text-gray-400 uppercase tracking-wider border-b border-[#F3F4F6]">
                    <th className="py-4 px-6 w-12 text-center" />
                    <th className="py-4 px-4">Chapter & Topics</th>
                    <th className="py-4 px-4 w-20 text-center">Quantity</th>
                    {!isAssignmentMode && <th className="py-4 px-4 w-20 text-center">Marks</th>}
                    <th className="py-4 px-4 w-32">Difficulty</th>
                    <th className="py-4 px-4 w-48">Question Type</th>
                    <th className="py-4 px-4 w-12 text-center" />
                  </tr>
                )}
              </thead>
              <tbody className="divide-y divide-gray-50">
                <AnimatePresence>
                  {fields.map((field, index) => (
                    <TableRow
                      key={field.id}
                      index={index}
                      field={field}
                      availableTopics={finalChapters}
                      chapterGroups={finalChapterGroups}
                      subtopicsMap={subtopicsMap}
                      chaptersLoading={chaptersLoading}
                      remove={remove}
                      isCbseMode={isCbseMode}
                      mathsSyllabusClass={mathsClass}
                      mathsSubtopicsByKey={mathsSubtopicsByKey}
                      chapterMetaByName={chapterMetaByName}
                    />
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
          )}

          <motion.button
            whileTap={{ scale: 0.99 }}
            type="button"
            onClick={handleAddRow}
            className="w-full py-4 sm:py-5 mt-2 bg-[#F9FAFB] active:bg-[#F3F4F6] text-sm font-bold text-gray-500 hover:text-gray-700 rounded-b-2xl sm:rounded-b-[22px] flex items-center justify-center gap-2 transition-all group min-h-[48px]"
            style={{ WebkitTapHighlightColor: "transparent", touchAction: "manipulation" }}
          >
            <PlusCircle size={18} className="group-hover:scale-110 transition-transform" />
            {isCbseMode ? "Add Chapter for Pattern" : "Add Chapter Section"}
          </motion.button>
        </>
      )}
    </motion.div>
  );
};

// ==================== MAIN EXPORT ====================
export const TestRowEditor = ({
  activeMode = "Simple",
  isCbseMode = false,
}: {
  activeMode?: string;
  isCbseMode?: boolean;
}) => {
  return <SimpleModeView isCbseMode={isCbseMode} />;
};

export const FORMAT_MAP: Record<string, string> = {
  MCQ:                "mcq",
  Short:              "short_answer",
  Long:               "long_answer",
  Essay:              "long_answer",
  "Assertion-Reason": "assertion_reason",
  "Case-Study":       "case_based",
  JournalEntry:       "journal_entry",
  Ledger:             "ledger",
  TrialBalance:       "trial_balance",
};