// AUTO-GENERATED FROM RAG-BACKEND/test-generator-backend/syllabus/cbse_maths_2026_27.json
// Do not hand-edit stale Maths lists here.
export const CBSE_MATHS_SYLLABUS_RAW = {
  "schema_version": "1.0.0",
  "session": "2026-27",
  "subject": "Mathematics",
  "subject_aliases": [
    "Maths",
    "Math",
    "Mathematics",
    "Mathematics Standard",
    "Mathematics Basic"
  ],
  "excluded_subjects": [
    {
      "name": "Applied Mathematics",
      "code": "241",
      "classes": [
        "11",
        "12"
      ],
      "reason": "Separate CBSE subject sharing code 241 with Class X Mathematics Basic"
    }
  ],
  "source_urls": {
    "class_10": "https://cbseacademic.nic.in/web_material/CurriculumMain27/SecPart1/Maths_SecP1X_2026-27.pdf",
    "class_11_12": "https://cbseacademic.nic.in/web_material/CurriculumMain27/SecPart2/Maths_SecP2_2026-27.pdf",
    "index": "https://cbseacademic.nic.in/curriculum_2027.html",
    "sqp_class_10_basic": "https://cbseacademic.nic.in/web_material/SQP/ClassX_2026_27/MathsBasic-SQP.pdf",
    "doe_fallback_status": "unreachable_timeout",
    "ncert_website_status": "unreachable_tls_certificate_verify_failed"
  },
  "classes": {
    "10": {
      "title": "Class X Mathematics (2026-27)",
      "canonical_chapter_count": 14,
      "cbse_heading_count": 15,
      "total_marks": 80,
      "internal_assessment_marks": 20,
      "courses": [
        {
          "code": "041",
          "name": "Mathematics - Standard",
          "description": "Balanced across procedural, application, and higher-order thinking problems.",
          "typology": {
            "remembering_understanding": {
              "marks": 43,
              "percent": 54
            },
            "applying": {
              "marks": 19,
              "percent": 24
            },
            "analysing_evaluating_creating": {
              "marks": 18,
              "percent": 22
            }
          },
          "difficulty_profile": {
            "easy": 30,
            "medium": 45,
            "hard": 25
          }
        },
        {
          "code": "241",
          "name": "Mathematics - Basic",
          "description": "Same 14 chapters as Standard (041), skewed toward foundational recall & direct application.",
          "typology": {
            "remembering_understanding": {
              "marks": 60,
              "percent": 75
            },
            "applying": {
              "marks": 12,
              "percent": 15
            },
            "analysing_evaluating_creating": {
              "marks": 8,
              "percent": 10
            }
          },
          "difficulty_profile": {
            "easy": 60,
            "medium": 30,
            "hard": 10
          }
        }
      ],
      "units": [
        {
          "id": "10-U1",
          "number": 1,
          "roman": "I",
          "name": "Number Systems",
          "marks": 6,
          "chapters": [
            {
              "id": "10-real-numbers",
              "number": 1,
              "ncert_chapter_no": 1,
              "name": "Real Numbers",
              "name_hi": "वास्तविक संख्याएँ",
              "db_chapter": "Real Numbers",
              "aliases": [
                "Real Numbers",
                "Real Number",
                "वास्तविक संख्याएँ"
              ],
              "legacy_ids": [
                "Real Numbers"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-real-numbers-fta",
                  "name": "Fundamental Theorem of Arithmetic",
                  "ncert_section": "1.2",
                  "subtopics": [
                    "Fundamental Theorem of Arithmetic — statement and prime factorisation",
                    "HCF and LCM using prime factorisation",
                    "Checking whether a^n ends with the digit 0 and composite number proofs"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-real-numbers-irrationality",
                  "name": "Proofs of irrationality",
                  "ncert_section": "1.3",
                  "subtopics": [
                    "Proofs of irrationality of √2, √3, √5",
                    "Irrationality of combined expressions (e.g., 3 + 2√5, 1/√2)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-real-numbers-euclid-legacy",
                  "name": "Euclid's division lemma and algorithm (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Euclid's division lemma",
                    "Euclid's division algorithm for HCF"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": true
                },
                {
                  "id": "10-real-numbers-decimals-legacy",
                  "name": "Decimal expansions of rational numbers (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Terminating and non-terminating repeating decimal expansions"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "10-U2",
          "number": 2,
          "roman": "II",
          "name": "Algebra",
          "marks": 20,
          "chapters": [
            {
              "id": "10-polynomials",
              "number": 2,
              "ncert_chapter_no": 2,
              "name": "Polynomials",
              "name_hi": "बहुपद",
              "db_chapter": "Polynomials",
              "aliases": [
                "Polynomials",
                "Polynomial",
                "बहुपद"
              ],
              "legacy_ids": [
                "Polynomials"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-polynomials-zeros",
                  "name": "Zeros of a polynomial",
                  "ncert_section": "2.2",
                  "subtopics": [
                    "Geometrical meaning of the zeros of a polynomial",
                    "Finding number of zeros from the graph of y = p(x)",
                    "Finding zeros of a quadratic polynomial algebraically"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-polynomials-coefficients",
                  "name": "Relationship between zeros and coefficients of quadratic polynomials",
                  "ncert_section": "2.3",
                  "subtopics": [
                    "Sum and product of zeros (α + β = -b/a, αβ = c/a) of quadratic polynomials",
                    "Forming a quadratic polynomial given sum and product of zeros",
                    "Symmetric expressions of zeros of a quadratic polynomial"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-polynomials-division-legacy",
                  "name": "Division algorithm for polynomials and cubic polynomials (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Division algorithm for polynomials",
                    "Relationship between zeros and coefficients of cubic polynomials"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "10-pair-linear-equations",
              "number": 3,
              "ncert_chapter_no": 3,
              "name": "Pair of Linear Equations in Two Variables",
              "name_hi": "दो चर वाले रैखिक समीकरण युग्म",
              "db_chapter": "Pair of Linear Equations in Two Variables",
              "aliases": [
                "Pair of Linear Equations in Two Variables",
                "Pair of Linear Equations",
                "Linear Equations in Two Variables",
                "दो चर वाले रैखिक समीकरण युग्म"
              ],
              "legacy_ids": [
                "Pair of Linear Equations",
                "Pair of Linear Equations in Two Variables"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-pair-linear-equations-graphical",
                  "name": "Graphical method and consistency",
                  "ncert_section": "3.2",
                  "subtopics": [
                    "Formulating a pair of linear equations in two variables",
                    "Graphical method of solution of a pair of linear equations",
                    "Consistency/inconsistency and algebraic conditions (a₁/a₂, b₁/b₂, c₁/c₂) for number of solutions"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-pair-linear-equations-algebraic",
                  "name": "Algebraic methods: substitution and elimination",
                  "ncert_section": "3.3",
                  "subtopics": [
                    "Algebraic solution by substitution method",
                    "Algebraic solution by elimination method",
                    "Simple situational word problems"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-pair-linear-equations-cross-mult-legacy",
                  "name": "Cross-multiplication method and reducible equations (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Cross-multiplication method",
                    "Equations reducible to a pair of linear equations"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "10-quadratic-equations",
              "number": 4,
              "ncert_chapter_no": 4,
              "name": "Quadratic Equations",
              "name_hi": "द्विघात समीकरण",
              "db_chapter": "Quadratic Equations",
              "aliases": [
                "Quadratic Equations",
                "Quadratic Equation",
                "द्विघात समीकरण"
              ],
              "legacy_ids": [
                "Quadratic Equations"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-quadratic-equations-standard",
                  "name": "Standard form and factorisation",
                  "ncert_section": "4.2-4.3",
                  "subtopics": [
                    "Standard form ax² + bx + c = 0 (a ≠ 0) and checking quadratic equations",
                    "Solutions of quadratic equations by factorisation (real roots only)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-quadratic-equations-formula-nature",
                  "name": "Quadratic formula, discriminant and nature of roots",
                  "ncert_section": "4.4",
                  "subtopics": [
                    "Solutions by quadratic formula (only real roots)",
                    "Relationship between discriminant (D = b² − 4ac) and nature of roots",
                    "Situational problems based on day-to-day activities"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-quadratic-equations-completing-square-legacy",
                  "name": "Method of completing the square (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Solution of a quadratic equation by completing the square"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "10-arithmetic-progressions",
              "number": 5,
              "ncert_chapter_no": 5,
              "name": "Arithmetic Progressions",
              "name_hi": "समांतर श्रेढ़ियाँ",
              "db_chapter": "Arithmetic Progressions",
              "aliases": [
                "Arithmetic Progressions",
                "Arithmetic Progression",
                "AP",
                "समांतर श्रेढ़ियाँ"
              ],
              "legacy_ids": [
                "Arithmetic Progressions"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-ap-nth-term",
                  "name": "Motivation and nth term of an AP",
                  "ncert_section": "5.2-5.3",
                  "subtopics": [
                    "Motivation for studying Arithmetic Progression, first term and common difference",
                    "Derivation and applications of the nth term of an AP"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-ap-sum-n-terms",
                  "name": "Sum of the first n terms of an AP",
                  "ncert_section": "5.4",
                  "subtopics": [
                    "Derivation and applications of sum of first n terms of an AP",
                    "Daily life situational problems based on AP"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "10-U3",
          "number": 3,
          "roman": "III",
          "name": "Coordinate Geometry",
          "marks": 6,
          "chapters": [
            {
              "id": "10-coordinate-geometry",
              "number": 7,
              "ncert_chapter_no": 7,
              "name": "Coordinate Geometry",
              "name_hi": "निर्देशांक ज्यामिति",
              "db_chapter": "Coordinate Geometry",
              "aliases": [
                "Coordinate Geometry",
                "Co-ordinate Geometry",
                "निर्देशांक ज्यामिति"
              ],
              "legacy_ids": [
                "Coordinate Geometry"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-coordinate-distance",
                  "name": "Distance formula",
                  "ncert_section": "7.2",
                  "subtopics": [
                    "Review of concepts of coordinate geometry",
                    "Distance formula and problems on collinearity, types of triangles/quadrilaterals and equidistant points"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-coordinate-section",
                  "name": "Section formula (internal division)",
                  "ncert_section": "7.3",
                  "subtopics": [
                    "Section formula (internal division)",
                    "Mid-point formula and points of trisection"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-coordinate-area-legacy",
                  "name": "Area of a triangle using coordinates (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Area of a triangle by coordinate formula"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            }
          ]
        },
        {
          "id": "10-U4",
          "number": 4,
          "roman": "IV",
          "name": "Geometry",
          "marks": 15,
          "chapters": [
            {
              "id": "10-triangles",
              "number": 6,
              "ncert_chapter_no": 6,
              "name": "Triangles",
              "name_hi": "त्रिभुज",
              "db_chapter": "Triangles",
              "aliases": [
                "Triangles",
                "Triangle",
                "त्रिभुज"
              ],
              "legacy_ids": [
                "Triangles"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-triangles-bpt",
                  "name": "Similar triangles and Basic Proportionality Theorem",
                  "ncert_section": "6.2-6.3",
                  "subtopics": [
                    "Definitions, examples and counter examples of similar figures and triangles",
                    "Basic Proportionality Theorem (Thales' Theorem — proof and applications)",
                    "Converse of Basic Proportionality Theorem (statement and applications)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-triangles-criteria",
                  "name": "Criteria for similarity of triangles",
                  "ncert_section": "6.4",
                  "subtopics": [
                    "AAA / AA similarity criterion (state without proof and apply)",
                    "SSS similarity criterion (state without proof and apply)",
                    "SAS similarity criterion (state without proof and apply)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-triangles-areas-pythagoras-legacy",
                  "name": "Areas of similar triangles and Pythagoras theorem (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Ratio of areas of two similar triangles",
                    "Pythagoras theorem and its converse"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "10-circles",
              "number": 10,
              "ncert_chapter_no": 10,
              "name": "Circles",
              "name_hi": "वृत्त",
              "db_chapter": "Circles",
              "aliases": [
                "Circles",
                "वृत्त"
              ],
              "legacy_ids": [
                "Circles"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-circles-tangent-perpendicular",
                  "name": "Tangent to a circle at point of contact",
                  "ncert_section": "10.2",
                  "subtopics": [
                    "Tangent at a point of contact and secant vs tangent",
                    "Theorem (Prove): Tangent at any point of a circle is perpendicular to the radius through the point of contact"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-circles-external-tangents",
                  "name": "Tangents from an external point",
                  "ncert_section": "10.3",
                  "subtopics": [
                    "Number of tangents from a point on or outside a circle",
                    "Theorem (Prove): Lengths of tangents drawn from an external point to a circle are equal and applications"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "10-U5",
          "number": 5,
          "roman": "V",
          "name": "Trigonometry",
          "marks": 12,
          "chapters": [
            {
              "id": "10-intro-trigonometry",
              "number": 8,
              "ncert_chapter_no": 8,
              "name": "Introduction to Trigonometry",
              "name_hi": "त्रिकोणमिति का परिचय",
              "db_chapter": "Introduction to Trigonometry",
              "aliases": [
                "Introduction to Trigonometry",
                "Trigonometry",
                "Trigonometric Identities",
                "त्रिकोणमिति का परिचय",
                "त्रिकोणमितीय सर्वसमिकाएँ"
              ],
              "legacy_ids": [
                "Introduction to Trigonometry",
                "Trigonometric Identities"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-trig-ratios",
                  "name": "Trigonometric ratios of acute angles",
                  "ncert_section": "8.2",
                  "subtopics": [
                    "Trigonometric ratios of an acute angle of a right-angled triangle (well-defined proof)",
                    "Relationships between trigonometric ratios (reciprocal and quotient relations)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-trig-specific-angles",
                  "name": "Trigonometric ratios of 0°, 30°, 45°, 60°, 90°",
                  "ncert_section": "8.3",
                  "subtopics": [
                    "Motivate ratios defined at 0° and 90° and values at 30°, 45° and 60°",
                    "Evaluating trigonometric expressions and solving angle equations"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-trig-identities",
                  "name": "Trigonometric Identities",
                  "ncert_section": "8.4",
                  "subtopics": [
                    "Proof and applications of the identity sin²A + cos²A = 1",
                    "Proving simple trigonometric identities (only simple identities)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-trig-complementary-legacy",
                  "name": "Trigonometric ratios of complementary angles (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Trigonometric ratios of complementary angles (90° − A)"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "10-some-applications-trigonometry",
              "number": 9,
              "ncert_chapter_no": 9,
              "name": "Some Applications of Trigonometry",
              "name_hi": "त्रिकोणमिति के कुछ अनुप्रयोग",
              "db_chapter": "Some Applications of Trigonometry",
              "aliases": [
                "Some Applications of Trigonometry",
                "Heights and Distances",
                "Heights and Distance",
                "Applications of Trigonometry",
                "त्रिकोणमिति के कुछ अनुप्रयोग",
                "ऊँचाई और दूरी"
              ],
              "legacy_ids": [
                "Some Applications of Trigonometry",
                "Heights and Distances"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-heights-distances",
                  "name": "Heights and Distances",
                  "ncert_section": "9.1",
                  "subtopics": [
                    "Angle of elevation and angle of depression (line of sight)",
                    "Simple problems using a single right triangle (angles 30°, 45°, 60° only)",
                    "Problems involving not more than two right triangles (angles 30°, 45°, 60° only)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "10-U6",
          "number": 6,
          "roman": "VI",
          "name": "Mensuration",
          "marks": 10,
          "chapters": [
            {
              "id": "10-areas-related-to-circles",
              "number": 11,
              "ncert_chapter_no": 11,
              "name": "Areas Related to Circles",
              "name_hi": "वृत्तों से संबंधित क्षेत्रफल",
              "db_chapter": "Areas Related to Circles",
              "aliases": [
                "Areas Related to Circles",
                "Area Related to Circles",
                "वृत्तों से संबंधित क्षेत्रफल"
              ],
              "legacy_ids": [
                "Areas Related to Circles"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-areas-sectors-segments",
                  "name": "Area of sectors and segments of a circle",
                  "ncert_section": "11.1",
                  "subtopics": [
                    "Length of an arc and perimeter/circumference of a sector",
                    "Area of sectors of a circle",
                    "Area of segments of a circle (restricted to central angles 60°, 90°, and 120° only)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "10-surface-areas-volumes",
              "number": 12,
              "ncert_chapter_no": 12,
              "name": "Surface Areas and Volumes",
              "name_hi": "पृष्ठीय क्षेत्रफल और आयतन",
              "db_chapter": "Surface Areas and Volumes",
              "aliases": [
                "Surface Areas and Volumes",
                "Surface Areas & Volumes",
                "Surface Area and Volume",
                "पृष्ठीय क्षेत्रफल और आयतन"
              ],
              "legacy_ids": [
                "Surface Areas and Volumes",
                "Surface Areas & Volumes"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-sav-surface-area",
                  "name": "Surface area of a combination of solids",
                  "ncert_section": "12.2",
                  "subtopics": [
                    "Surface areas of combinations of any two solids (cubes, cuboids, spheres, hemispheres, right circular cylinders/cones)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-sav-volume",
                  "name": "Volume of a combination of solids",
                  "ncert_section": "12.3",
                  "subtopics": [
                    "Volumes of combinations of any two solids (cubes, cuboids, spheres, hemispheres, right circular cylinders/cones)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-sav-conversion-frustum-legacy",
                  "name": "Conversion of solid shape and frustum of a cone (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Conversion of solid from one shape to another",
                    "Frustum of a cone"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            }
          ]
        },
        {
          "id": "10-U7",
          "number": 7,
          "roman": "VII",
          "name": "Statistics and Probability",
          "marks": 11,
          "chapters": [
            {
              "id": "10-statistics",
              "number": 13,
              "ncert_chapter_no": 13,
              "name": "Statistics",
              "name_hi": "सांख्यिकी",
              "db_chapter": "Statistics",
              "aliases": [
                "Statistics",
                "सांख्यिकी"
              ],
              "legacy_ids": [
                "Statistics"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-statistics-grouped",
                  "name": "Mean, median and mode of grouped data",
                  "ncert_section": "13.2-13.4",
                  "subtopics": [
                    "Mean of grouped data (direct, assumed mean, and step-deviation methods)",
                    "Mode of grouped data (avoiding bimodal situations)",
                    "Median of grouped data and cumulative frequency",
                    "Empirical relationship: 3 Median = Mode + 2 Mean"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "10-statistics-ogive-legacy",
                  "name": "Graphical representation of cumulative frequency distribution / Ogive (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Less-than and more-than cumulative frequency ogives"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "10-probability",
              "number": 14,
              "ncert_chapter_no": 14,
              "name": "Probability",
              "name_hi": "प्रायिकता",
              "db_chapter": "Probability",
              "aliases": [
                "Probability",
                "प्रायिकता"
              ],
              "legacy_ids": [
                "Probability"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "10-probability-classical",
                  "name": "Classical definition of probability and simple problems",
                  "ncert_section": "14.1",
                  "subtopics": [
                    "Classical definition of probability: P(E) = n(E)/n(S)",
                    "Sure event, impossible event, and complementary events: P(E) + P(not E) = 1",
                    "Simple problems on finding probability of an event (coins, dice, playing cards, numbers)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        }
      ],
      "removed_chapters": [
        {
          "id": "10-constructions",
          "name": "Constructions",
          "name_hi": "रचनाएँ",
          "aliases": [
            "Constructions",
            "Construction",
            "रचनाएँ"
          ],
          "in_cbse_syllabus": false,
          "has_ncert_chunks": false,
          "reason": "Deleted from Rationalised NCERT Class X textbook and CBSE 2026-27 syllabus"
        }
      ]
    },
    "11": {
      "title": "Class XI Mathematics (2026-27)",
      "canonical_chapter_count": 14,
      "formative_chapter_count": 1,
      "total_marks": 80,
      "internal_assessment_marks": 20,
      "chapter_weightage_note": "No chapter/unit-wise weightage. Care to be taken to cover all the chapters.",
      "courses": [
        {
          "code": "041",
          "name": "Mathematics",
          "typology": {
            "remembering_understanding": {
              "marks": 44,
              "percent": 55
            },
            "applying": {
              "marks": 20,
              "percent": 25
            },
            "analysing_evaluating_creating": {
              "marks": 16,
              "percent": 20
            }
          },
          "difficulty_profile": {
            "easy": 30,
            "medium": 45,
            "hard": 25
          }
        }
      ],
      "units": [
        {
          "id": "11-U1",
          "number": 1,
          "roman": "I",
          "name": "Sets and Functions",
          "marks": 23,
          "chapters": [
            {
              "id": "11-sets",
              "number": 1,
              "ncert_chapter_no": 1,
              "name": "Sets",
              "name_hi": "समुच्चय",
              "db_chapter": "SETS",
              "aliases": [
                "Sets",
                "SETS",
                "Set",
                "समुच्चय"
              ],
              "legacy_ids": [
                "SETS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-sets-basics",
                  "name": "Sets, representations, types and subsets",
                  "ncert_section": "1.2-1.6",
                  "subtopics": [
                    "Sets and their representations, Empty set, Finite and Infinite sets, Equal sets",
                    "Subsets, subsets of a set of real numbers especially intervals (with notations), Universal set"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-sets-operations",
                  "name": "Venn diagrams, operations and complement",
                  "ncert_section": "1.9-1.10",
                  "subtopics": [
                    "Venn diagrams, Union and Intersection of sets, Difference of sets",
                    "Complement of a set and properties of complement"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-sets-practical-union",
                  "name": "Practical problems on Union and Intersection of two sets",
                  "ncert_section": null,
                  "subtopics": [
                    "Practical problems on Union and Intersection of two sets (n(A∪B) word problems)"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "11-relations-and-functions",
              "number": 2,
              "ncert_chapter_no": 2,
              "name": "Relations and Functions",
              "name_hi": "संबंध एवं फलन",
              "db_chapter": "RELATIONS AND FUNCTIONS",
              "aliases": [
                "Relations and Functions",
                "Relations & Functions",
                "RELATIONS AND FUNCTIONS",
                "RELATIONS AND FUNCTIONS_CLASS_11",
                "संबंध एवं फलन"
              ],
              "legacy_ids": [
                "RELATIONS AND FUNCTIONS",
                "RELATIONS AND FUNCTIONS_CLASS_11"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-rel-cartesian-relations",
                  "name": "Cartesian product and relations",
                  "ncert_section": "2.2-2.3",
                  "subtopics": [
                    "Ordered pairs, Cartesian product of sets (including R × R × R) and element count",
                    "Relation, pictorial diagrams, domain, co-domain and range of a relation"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-rel-functions-graphs",
                  "name": "Functions, real-valued functions and algebra of functions",
                  "ncert_section": "2.4",
                  "subtopics": [
                    "Function as a special type of relation: domain, co-domain and range",
                    "Real valued functions & graphs (constant, identity, polynomial, rational, modulus, signum, exponential, logarithmic, greatest integer)",
                    "Sum, difference, product and quotients of functions"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-rel-composition-formative",
                  "name": "Composition of Functions",
                  "ncert_section": null,
                  "subtopics": [
                    "Composition of Functions (formative assessment only)"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "11-trigonometric-functions",
              "number": 3,
              "ncert_chapter_no": 3,
              "name": "Trigonometric Functions",
              "name_hi": "त्रिकोणमितीय फलन",
              "db_chapter": "TRIGONOMETRIC FUNCTIONS",
              "aliases": [
                "Trigonometric Functions",
                "TRIGONOMETRIC FUNCTIONS",
                "त्रिकोणमितीय फलन"
              ],
              "legacy_ids": [
                "TRIGONOMETRIC FUNCTIONS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-trig-angles-unit-circle",
                  "name": "Angles (radians/degrees) and unit-circle trigonometric functions",
                  "ncert_section": "3.2-3.3",
                  "subtopics": [
                    "Positive and negative angles; measuring angles in radians and degrees and conversion",
                    "Unit-circle definition of trigonometric functions, sin²x + cos²x = 1, signs, domain, range and graphs"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-trig-compound-identities",
                  "name": "Trigonometric identities of sum, difference and multiple angles",
                  "ncert_section": "3.4",
                  "subtopics": [
                    "Compound angle formulae: sin(x±y), cos(x±y), tan(x±y), cot(x±y)",
                    "Transformation identities (sin α ± sin β, cos α ± cos β)",
                    "Identities related to sin 2x, cos 2x, tan 2x, sin 3x, cos 3x and tan 3x"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-trig-equations-formative",
                  "name": "General solution of trigonometric equations",
                  "ncert_section": null,
                  "subtopics": [
                    "General solution of trigonometric equations of type sin y = sin a, cos y = cos a and tan y = tan a"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "11-U2",
          "number": 2,
          "roman": "II",
          "name": "Algebra",
          "marks": 25,
          "chapters": [
            {
              "id": "11-complex-numbers",
              "number": 4,
              "ncert_chapter_no": 4,
              "name": "Complex Numbers and Quadratic Equations",
              "name_hi": "सम्मिश्र संख्याएँ और द्विघातीय समीकरण",
              "db_chapter": "COMPLEX NUMBERS AND QUADRATIC EQUATIONS",
              "aliases": [
                "Complex Numbers and Quadratic Equations",
                "COMPLEX NUMBERS AND QUADRATIC EQUATIONS",
                "Complex Numbers",
                "सम्मिश्र संख्याएँ और द्विघातीय समीकरण"
              ],
              "legacy_ids": [
                "COMPLEX NUMBERS AND QUADRATIC EQUATIONS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-complex-algebra",
                  "name": "Algebraic properties and Argand plane",
                  "ncert_section": "4.2-4.4",
                  "subtopics": [
                    "Need for complex numbers (√−1) and standard form a + ib",
                    "Algebraic properties and identities of complex numbers",
                    "Modulus, conjugate and Argand plane representation"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-complex-polar-fta-formative",
                  "name": "Polar representation, Fundamental Theorem of Algebra, quadratic equations",
                  "ncert_section": null,
                  "subtopics": [
                    "Polar representation of complex numbers",
                    "Statement of Fundamental Theorem of Algebra and complex solutions of quadratic equations"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "11-linear-inequalities",
              "number": 5,
              "ncert_chapter_no": 5,
              "name": "Linear Inequalities",
              "name_hi": "रैखिक असमिकाएँ",
              "db_chapter": "LINEAR INEQUALITIES",
              "aliases": [
                "Linear Inequalities",
                "LINEAR INEQUALITIES",
                "रैखिक असमिकाएँ"
              ],
              "legacy_ids": [
                "LINEAR INEQUALITIES"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-inequalities-one-var",
                  "name": "Algebraic solutions of linear inequalities in one variable",
                  "ncert_section": "5.2-5.3",
                  "subtopics": [
                    "Linear inequalities and algebraic solutions in one variable",
                    "Representation of solutions on the number line and word problems"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-inequalities-two-var-formative",
                  "name": "Graphical solution of linear inequalities in two variables",
                  "ncert_section": null,
                  "subtopics": [
                    "Graphical solution of linear inequalities and systems of linear inequalities in two variables"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "11-permutations-combinations",
              "number": 6,
              "ncert_chapter_no": 6,
              "name": "Permutations and Combinations",
              "name_hi": "क्रमचय और संचय",
              "db_chapter": "PERMUTATIONS AND COMBINATIONS",
              "aliases": [
                "Permutations and Combinations",
                "PERMUTATIONS AND COMBINATIONS",
                "क्रमचय और संचय"
              ],
              "legacy_ids": [
                "PERMUTATIONS AND COMBINATIONS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-pnc-all",
                  "name": "Fundamental principle of counting, permutations and combinations",
                  "ncert_section": "6.2-6.4",
                  "subtopics": [
                    "Fundamental principle of counting and factorial n (n!)",
                    "Permutations (nPr), derivation and permutations when objects are not all distinct",
                    "Combinations (nCr), connections with nPr and simple applications"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "11-binomial-theorem",
              "number": 7,
              "ncert_chapter_no": 7,
              "name": "Binomial Theorem",
              "name_hi": "द्विपद प्रमेय",
              "db_chapter": "BINOMIALTHEOREM",
              "aliases": [
                "Binomial Theorem",
                "BINOMIALTHEOREM",
                "BINOMIAL THEOREM",
                "द्विपद प्रमेय"
              ],
              "legacy_ids": [
                "BINOMIALTHEOREM",
                "BINOMIAL THEOREM"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-binomial-positive-index",
                  "name": "Binomial theorem for positive integral indices",
                  "ncert_section": "7.2",
                  "subtopics": [
                    "Historical perspective and Pascal's triangle",
                    "Statement and proof of binomial theorem for positive integral indices and simple applications"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-binomial-general-middle-formative",
                  "name": "General and middle term in binomial expansion",
                  "ncert_section": null,
                  "subtopics": [
                    "General term and middle term in binomial expansion"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "11-sequence-and-series",
              "number": 8,
              "ncert_chapter_no": 8,
              "name": "Sequence and Series",
              "name_hi": "अनुक्रम तथा श्रेणी",
              "db_chapter": "SEQUENCES AND SERIES",
              "aliases": [
                "Sequence and Series",
                "Sequences and Series",
                "SEQUENCES AND SERIES",
                "SEQUENCE AND SERIES",
                "अनुक्रम तथा श्रेणी"
              ],
              "legacy_ids": [
                "SEQUENCES AND SERIES",
                "Sequences and Series"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-seq-gp-am-gm",
                  "name": "Arithmetic Mean, Geometric Progression and A.M.–G.M. relation",
                  "ncert_section": "8.2-8.5",
                  "subtopics": [
                    "Sequence and series concepts and Arithmetic Mean (A.M.)",
                    "Geometric Progression (G.P.): general term and sum of n terms",
                    "Infinite G.P. and its sum",
                    "Geometric Mean (G.M.) and relation between A.M. and G.M."
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-seq-special-sums-formative",
                  "name": "Formulae for special sums ∑k, ∑k², ∑k³",
                  "ncert_section": null,
                  "subtopics": [
                    "Special sums of first n natural numbers: ∑k, ∑k² and ∑k³"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "11-U3",
          "number": 3,
          "roman": "III",
          "name": "Coordinate Geometry",
          "marks": 12,
          "chapters": [
            {
              "id": "11-straight-lines",
              "number": 9,
              "ncert_chapter_no": 9,
              "name": "Straight Lines",
              "name_hi": "सरल रेखाएँ",
              "db_chapter": "STRAIGHT LINES",
              "aliases": [
                "Straight Lines",
                "STRAIGHT LINES",
                "Straight Line",
                "सरल रेखाएँ"
              ],
              "legacy_ids": [
                "STRAIGHT LINES"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-lines-slope-forms",
                  "name": "Slope, angle, forms of equation and distance formulas",
                  "ncert_section": "9.2-9.4",
                  "subtopics": [
                    "Slope of a line, conditions for parallelism/perpendicularity and angle between two lines",
                    "Various forms of equations of a line: parallel to axis, point-slope, slope-intercept, two-point, intercept form",
                    "Distance of a point from a line and distance between two parallel lines"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-lines-normal-general-formative",
                  "name": "Normal form and general equation of a line",
                  "ncert_section": null,
                  "subtopics": [
                    "Normal form and general equation of a line"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "11-conic-sections",
              "number": 10,
              "ncert_chapter_no": 10,
              "name": "Conic Sections",
              "name_hi": "शंकु परिच्छेद",
              "db_chapter": "CONIC SECTIONS",
              "aliases": [
                "Conic Sections",
                "CONIC SECTIONS",
                "Conic Section",
                "शंकु परिच्छेद"
              ],
              "legacy_ids": [
                "CONIC SECTIONS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-conics-standard",
                  "name": "Sections of a cone: circle, parabola, ellipse, hyperbola",
                  "ncert_section": "10.3-10.6",
                  "subtopics": [
                    "Sections of a cone and degenerated conic sections (point, line, intersecting lines)",
                    "Standard equation and properties of a circle",
                    "Standard equations and simple properties of parabola (including latus rectum)",
                    "Standard equations and simple properties of ellipse and hyperbola"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "11-intro-3d-geometry",
              "number": 11,
              "ncert_chapter_no": 11,
              "name": "Introduction to Three-dimensional Geometry",
              "name_hi": "त्रिविमीय ज्यामिति का परिचय",
              "db_chapter": "INTRODUCTION TO THREE DIMENSIONAL GEOMETRY",
              "aliases": [
                "Introduction to Three-dimensional Geometry",
                "Introduction to Three Dimensional Geometry",
                "INTRODUCTION TO THREE DIMENSIONAL GEOMETRY",
                "Introduction to 3D Geometry",
                "त्रिविमीय ज्यामिति का परिचय"
              ],
              "legacy_ids": [
                "INTRODUCTION TO THREE DIMENSIONAL GEOMETRY"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-3d-coordinates-distance",
                  "name": "Coordinates and distance between two points in 3D",
                  "ncert_section": "11.3-11.4",
                  "subtopics": [
                    "Coordinate axes and coordinate planes in three dimensions",
                    "Coordinates of a point in space and octants",
                    "Distance between two points in three dimensions"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-3d-section-formative",
                  "name": "Section formula",
                  "ncert_section": null,
                  "subtopics": [
                    "Section formula in three-dimensional geometry"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "11-U4",
          "number": 4,
          "roman": "IV",
          "name": "Calculus",
          "marks": 8,
          "chapters": [
            {
              "id": "11-limits-and-derivatives",
              "number": 12,
              "ncert_chapter_no": 12,
              "name": "Limits and Derivatives",
              "name_hi": "सीमा और अवकलज",
              "db_chapter": "LIMITS AND DERIVATIVES",
              "aliases": [
                "Limits and Derivatives",
                "LIMITS AND DERIVATIVES",
                "सीमा और अवकलज"
              ],
              "legacy_ids": [
                "LIMITS AND DERIVATIVES"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-limits",
                  "name": "Intuitive idea and evaluation of limits",
                  "ncert_section": "12.3-12.4",
                  "subtopics": [
                    "Intuitive idea of limit",
                    "Limits of polynomials and rational functions",
                    "Limits of trigonometric, exponential and logarithmic functions"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-derivatives",
                  "name": "Derivatives and rules of differentiation",
                  "ncert_section": "12.2, 12.5",
                  "subtopics": [
                    "Derivative as rate of change and slope of tangent (first principles)",
                    "Derivative of sum, difference, product and quotient of polynomial and trigonometric functions"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-derivatives-chain-rule-formative",
                  "name": "Derivatives of composite functions (Chain rule)",
                  "ncert_section": null,
                  "subtopics": [
                    "Derivatives of composite functions (Chain rule)"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "11-U5",
          "number": 5,
          "roman": "V",
          "name": "Statistics and Probability",
          "marks": 12,
          "chapters": [
            {
              "id": "11-statistics",
              "number": 13,
              "ncert_chapter_no": 13,
              "name": "Statistics",
              "name_hi": "सांख्यिकी",
              "db_chapter": "STATISTICS",
              "aliases": [
                "Statistics",
                "STATISTICS",
                "सांख्यिकी"
              ],
              "legacy_ids": [
                "STATISTICS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-statistics-dispersion",
                  "name": "Measures of Dispersion: Range, Mean deviation, variance and standard deviation",
                  "ncert_section": "13.4-13.5",
                  "subtopics": [
                    "Measures of dispersion: Range",
                    "Mean deviation about mean and median for ungrouped and grouped data",
                    "Variance and standard deviation of ungrouped, discrete and continuous frequency distributions"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            },
            {
              "id": "11-probability",
              "number": 14,
              "ncert_chapter_no": 14,
              "name": "Probability",
              "name_hi": "प्रायिकता",
              "db_chapter": "PROBABILITY",
              "aliases": [
                "Probability",
                "PROBABILITY",
                "PROBABILITY_CLASS_11",
                "प्रायिकता"
              ],
              "legacy_ids": [
                "PROBABILITY",
                "PROBABILITY_CLASS_11"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "11-probability-axiomatic",
                  "name": "Events and Axiomatic (set theoretic) probability",
                  "ncert_section": "14.1-14.2",
                  "subtopics": [
                    "Events: occurrence of events, 'not', 'and' and 'or' events, exhaustive and mutually exclusive events",
                    "Axiomatic (set theoretic) probability and addition rule of probability",
                    "Probability of an event and probability of 'not', 'and', 'or' events"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "11-probability-sample-space-formative",
                  "name": "Random experiments; outcomes, sample space (set representation)",
                  "ncert_section": null,
                  "subtopics": [
                    "Random experiments, outcomes and set representation of sample space"
                  ],
                  "assessment_scope": "formative_only",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        }
      ],
      "formative_only_chapters": [
        {
          "id": "11-mathematical-induction",
          "unit_id": "11-U2",
          "unit_name": "Algebra",
          "number": 15,
          "ncert_chapter_no": null,
          "name": "Principle of Mathematical Induction",
          "name_hi": "गणितीय आगमन का सिद्धांत",
          "db_chapter": null,
          "aliases": [
            "Principle of Mathematical Induction",
            "Mathematical Induction",
            "PMI",
            "गणितीय आगमन का सिद्धांत"
          ],
          "legacy_ids": [],
          "assessment_scope": "formative_only",
          "has_ncert_chunks": false,
          "topics": [
            {
              "id": "11-pmi-process",
              "name": "Process of the proof by induction and simple applications",
              "ncert_section": null,
              "subtopics": [
                "Natural numbers as the least inductive subset of real numbers",
                "Process of the proof by mathematical induction and simple applications"
              ],
              "assessment_scope": "formative_only",
              "in_cbse_syllabus": true,
              "verified": true
            }
          ]
        }
      ],
      "removed_chapters": [
        {
          "id": "11-mathematical-reasoning",
          "name": "Mathematical Reasoning",
          "name_hi": "गणितीय विवेचन",
          "aliases": [
            "Mathematical Reasoning",
            "Mathematically Acceptable Statements",
            "गणितीय विवेचन"
          ],
          "in_cbse_syllabus": false,
          "has_ncert_chunks": false,
          "reason": "Absent from CBSE 2026-27 PDF and Rationalised NCERT Class XI textbook"
        }
      ]
    },
    "12": {
      "title": "Class XII Mathematics (2026-27)",
      "canonical_chapter_count": 13,
      "total_marks": 80,
      "internal_assessment_marks": 20,
      "chapter_weightage_note": "No chapter wise weightage. Care to be taken to cover all the chapters",
      "courses": [
        {
          "code": "041",
          "name": "Mathematics",
          "typology": {
            "remembering_understanding": {
              "marks": 44,
              "percent": 55
            },
            "applying": {
              "marks": 20,
              "percent": 25
            },
            "analysing_evaluating_creating": {
              "marks": 16,
              "percent": 20
            }
          },
          "difficulty_profile": {
            "easy": 30,
            "medium": 45,
            "hard": 25
          }
        }
      ],
      "units": [
        {
          "id": "12-U1",
          "number": 1,
          "roman": "I",
          "name": "Relations and Functions",
          "marks": 8,
          "chapters": [
            {
              "id": "12-relations-and-functions",
              "number": 1,
              "ncert_chapter_no": 1,
              "name": "Relations and Functions",
              "name_hi": "संबंध एवं फलन",
              "db_chapter": "RELATIONS AND FUNCTIONS",
              "aliases": [
                "Relations and Functions",
                "RELATIONS AND FUNCTIONS",
                "RELATIONS AND FUNCTIONS_CLASS_12",
                "संबंध एवं फलन"
              ],
              "legacy_ids": [
                "Relations and Functions",
                "RELATIONS AND FUNCTIONS_CLASS_12"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-rf-relations",
                  "name": "Types of relations and equivalence relations",
                  "ncert_section": "1.2",
                  "subtopics": [
                    "Types of relations: reflexive, symmetric, transitive and equivalence relations",
                    "Equivalence classes"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-rf-functions",
                  "name": "One to one and onto functions",
                  "ncert_section": "1.3",
                  "subtopics": [
                    "One-one (injective) functions",
                    "Onto (surjective) functions and bijective functions"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-rf-composition-invertible-legacy",
                  "name": "Composition of functions, invertible functions and binary operations (Removed)",
                  "ncert_section": "1.4",
                  "subtopics": [
                    "Composition of functions and invertible functions",
                    "Binary operations"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "12-inverse-trigonometric-functions",
              "number": 2,
              "ncert_chapter_no": 2,
              "name": "Inverse Trigonometric Functions",
              "name_hi": "प्रतिलोम त्रिकोणमितीय फलन",
              "db_chapter": "INVERSE TRIGONOMETRIC FUNCTIONS",
              "aliases": [
                "Inverse Trigonometric Functions",
                "INVERSE TRIGONOMETRIC FUNCTIONS",
                "प्रतिलोम त्रिकोणमितीय फलन"
              ],
              "legacy_ids": [
                "Inverse Trigonometric Functions",
                "INVERSE TRIGONOMETRIC FUNCTIONS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-itf-principal",
                  "name": "Definition, domain, range, principal value branch and graphs",
                  "ncert_section": "2.2",
                  "subtopics": [
                    "Definition, domain and range of inverse trigonometric functions",
                    "Principal value branch evaluation",
                    "Graphs of inverse trigonometric functions"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-itf-properties-legacy",
                  "name": "Properties of inverse trigonometric functions (Removed)",
                  "ncert_section": "2.3",
                  "subtopics": [
                    "Properties and simplification identities of inverse trigonometric functions"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "12-U2",
          "number": 2,
          "roman": "II",
          "name": "Algebra",
          "marks": 10,
          "chapters": [
            {
              "id": "12-matrices",
              "number": 3,
              "ncert_chapter_no": 3,
              "name": "Matrices",
              "name_hi": "आव्यूह",
              "db_chapter": "MATRICES",
              "aliases": [
                "Matrices",
                "MATRICES",
                "Matrix",
                "आव्यूह"
              ],
              "legacy_ids": [
                "Matrices",
                "MATRICES"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-matrices-types-ops",
                  "name": "Concept, order, types and operations on matrices",
                  "ncert_section": "3.2-3.4",
                  "subtopics": [
                    "Concept, notation, order, equality and types of matrices (zero, identity)",
                    "Addition, scalar multiplication, matrix multiplication and properties (including non-commutativity and non-zero zero divisors of order 2)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-matrices-transpose-invertible",
                  "name": "Transpose, symmetric/skew-symmetric and invertible matrices",
                  "ncert_section": "3.5-3.7",
                  "subtopics": [
                    "Transpose of a matrix; symmetric and skew-symmetric matrices",
                    "Invertible matrices and proof of uniqueness of inverse (real entries)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-matrices-elementary-ops-legacy",
                  "name": "Elementary row and column operations (Removed)",
                  "ncert_section": "3.4/EX 3.4",
                  "subtopics": [
                    "Finding inverse of a matrix by elementary row/column operations"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": true
                }
              ]
            },
            {
              "id": "12-determinants",
              "number": 4,
              "ncert_chapter_no": 4,
              "name": "Determinants",
              "name_hi": "सारणिक",
              "db_chapter": "DETERMINANTS",
              "aliases": [
                "Determinants",
                "DETERMINANTS",
                "Determinant",
                "सारणिक"
              ],
              "legacy_ids": [
                "Determinants",
                "DETERMINANTS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-det-basics-area-minors",
                  "name": "Determinants (up to 3×3), area of a triangle, minors and co-factors",
                  "ncert_section": "4.2-4.4",
                  "subtopics": [
                    "Determinant of a square matrix (up to 3 × 3 matrices)",
                    "Applications of determinants in finding area of a triangle and collinearity",
                    "Minors and co-factors of matrix elements"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-det-adjoint-inverse-systems",
                  "name": "Adjoint, inverse and solving system of linear equations",
                  "ncert_section": "4.5-4.6",
                  "subtopics": [
                    "Adjoint and inverse of a square matrix",
                    "Consistency, inconsistency and number of solutions of linear systems",
                    "Solving system of linear equations in two or three variables (unique solution) using inverse of a matrix"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-det-properties-cramer-legacy",
                  "name": "Properties of determinants and Cramer's rule (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Properties of determinants",
                    "Cramer's rule"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            }
          ]
        },
        {
          "id": "12-U3",
          "number": 3,
          "roman": "III",
          "name": "Calculus",
          "marks": 35,
          "chapters": [
            {
              "id": "12-continuity-and-differentiability",
              "number": 5,
              "ncert_chapter_no": 5,
              "name": "Continuity and Differentiability",
              "name_hi": "सांतत्य तथा अवकलनीयता",
              "db_chapter": "CONTINUITY AND DIFFERENTIBILITY",
              "aliases": [
                "Continuity and Differentiability",
                "CONTINUITY AND DIFFERENTIBILITY",
                "CONTINUITY AND DIFFERENTIABILITY",
                "सांतत्य तथा अवकलनीयता"
              ],
              "legacy_ids": [
                "Continuity and Differentiability",
                "CONTINUITY AND DIFFERENTIBILITY",
                "CONTINUITY AND DIFFERENTIABILITY"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-cd-continuity-chain-implicit",
                  "name": "Continuity, differentiability, chain rule and implicit/inverse trig derivatives",
                  "ncert_section": "5.2-5.3",
                  "subtopics": [
                    "Continuity at a point and algebra of continuous functions",
                    "Differentiability and chain rule for composite functions",
                    "Derivatives of implicit functions and inverse trigonometric functions (sin⁻¹x, cos⁻¹x, tan⁻¹x)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-cd-exp-log-parametric-higher",
                  "name": "Exponential/logarithmic functions, parametric forms and second-order derivatives",
                  "ncert_section": "5.4-5.7",
                  "subtopics": [
                    "Exponential and logarithmic functions and their derivatives",
                    "Logarithmic differentiation",
                    "Derivatives of functions expressed in parametric forms",
                    "Second order derivatives"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-cd-mvt-legacy",
                  "name": "Mean Value Theorem (Rolle's and Lagrange's) (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Mean Value Theorem (Rolle's and Lagrange's)"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "12-applications-of-derivatives",
              "number": 6,
              "ncert_chapter_no": 6,
              "name": "Applications of Derivatives",
              "name_hi": "अवकलज के अनुप्रयोग",
              "db_chapter": "APPLICATION OF DERIVATIVES",
              "aliases": [
                "Applications of Derivatives",
                "Application of Derivatives",
                "APPLICATION OF DERIVATIVES",
                "APPLICATIONS OF DERIVATIVES",
                "अवकलज के अनुप्रयोग"
              ],
              "legacy_ids": [
                "Application of Derivatives",
                "APPLICATION OF DERIVATIVES"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-aod-rate-inc-dec-maxima",
                  "name": "Rate of change, increasing/decreasing functions and maxima/minima",
                  "ncert_section": "6.2-6.4",
                  "subtopics": [
                    "Rate of change of quantities",
                    "Increasing and decreasing functions",
                    "Maxima and minima (first derivative test and second derivative test)",
                    "Absolute maximum and minimum in a closed interval and simple real-life optimisation problems"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-aod-tangents-approx-legacy",
                  "name": "Tangents and normals, and Approximations (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Tangents and normals",
                    "Approximations using differentials"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "12-integrals",
              "number": 7,
              "ncert_chapter_no": 7,
              "name": "Integrals",
              "name_hi": "समाकलन",
              "db_chapter": "INTEGRALS",
              "aliases": [
                "Integrals",
                "INTEGRALS",
                "Integration",
                "समाकलन"
              ],
              "legacy_ids": [
                "Integrals",
                "INTEGRALS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-integrals-indefinite",
                  "name": "Indefinite integrals: substitution, partial fractions, by parts and special forms",
                  "ncert_section": "7.2-7.6",
                  "subtopics": [
                    "Integration as inverse process of differentiation",
                    "Integration by substitution and using trigonometric identities",
                    "Integrals of special quadratic/irrational forms (dx/(x²±a²), dx/√(ax²+bx+c), √(a²±x²) etc.)",
                    "Integration by partial fractions",
                    "Integration by parts and ∫ e^x[f(x) + f'(x)] dx"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-integrals-definite",
                  "name": "Fundamental Theorem of Calculus and definite integrals",
                  "ncert_section": "7.8-7.10",
                  "subtopics": [
                    "Fundamental Theorem of Calculus (without proof) and evaluation of definite integrals",
                    "Evaluation of definite integrals by substitution",
                    "Basic properties of definite integrals"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-integrals-limit-sum-legacy",
                  "name": "Definite integral as the limit of a sum (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Definite integral as the limit of a sum"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "12-application-of-integrals",
              "number": 8,
              "ncert_chapter_no": 8,
              "name": "Application of the Integrals",
              "name_hi": "समाकलनों के अनुप्रयोग",
              "db_chapter": "APPLICATION OF INTEGRALS",
              "aliases": [
                "Application of the Integrals",
                "Application of Integrals",
                "Applications of Integrals",
                "APPLICATION OF INTEGRALS",
                "APPLICATION OF THE INTEGRALS",
                "समाकलनों के अनुप्रयोग"
              ],
              "legacy_ids": [
                "Application of Integrals",
                "APPLICATION OF INTEGRALS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-aoi-simple-curves",
                  "name": "Area under simple curves (lines, circles, parabolas, ellipses)",
                  "ncert_section": "8.2",
                  "subtopics": [
                    "Area under simple curves: lines, circles, parabolas and ellipses in standard form only",
                    "Area bounded by a curve, coordinate axes and bounding ordinates/abscissae"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-aoi-two-curves-legacy",
                  "name": "Area between two curves (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Area bounded between two curves"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "12-differential-equations",
              "number": 9,
              "ncert_chapter_no": 9,
              "name": "Differential Equations",
              "name_hi": "अवकल समीकरण",
              "db_chapter": "DIFFERENTIAL EQUATIONS",
              "aliases": [
                "Differential Equations",
                "DIFFERENTIAL EQUATIONS",
                "अवकल समीकरण"
              ],
              "legacy_ids": [
                "Differential Equations",
                "DIFFERENTIAL EQUATIONS"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-de-basics-methods",
                  "name": "Order, degree, solutions and first-order differential equations",
                  "ncert_section": "9.2-9.4",
                  "subtopics": [
                    "Definition, order and degree of a differential equation",
                    "General and particular solutions of a differential equation",
                    "Method of separation of variables",
                    "Homogeneous differential equations of first order and first degree",
                    "Linear differential equations: dy/dx + py = q and dx/dy + px = q"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-de-formation-legacy",
                  "name": "Formation of differential equations (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Formation of differential equation whose general solution is given"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            }
          ]
        },
        {
          "id": "12-U4",
          "number": 4,
          "roman": "IV",
          "name": "Vectors and Three-dimensional Geometry",
          "marks": 14,
          "chapters": [
            {
              "id": "12-vectors",
              "number": 10,
              "ncert_chapter_no": 10,
              "name": "Vectors",
              "name_hi": "सदिश बीजगणित",
              "db_chapter": "VECTOR ALGEBRA",
              "aliases": [
                "Vectors",
                "Vector Algebra",
                "VECTOR ALGEBRA",
                "VECTORS",
                "सदिश बीजगणित"
              ],
              "legacy_ids": [
                "Vector Algebra",
                "VECTOR ALGEBRA",
                "Vectors"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-vectors-algebra",
                  "name": "Types, components, addition, scalar multiplication and section formula",
                  "ncert_section": "10.3-10.5",
                  "subtopics": [
                    "Vectors & scalars, magnitude and direction, direction cosines & direction ratios",
                    "Types of vectors, addition, multiplication by a scalar, components and position vector",
                    "Position vector of a point dividing a line segment in a given ratio (section formula)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-vectors-products",
                  "name": "Scalar (dot) product and vector (cross) product",
                  "ncert_section": "10.6",
                  "subtopics": [
                    "Scalar (dot) product of vectors, properties and projection of a vector on a line",
                    "Vector (cross) product of vectors and geometrical interpretation/applications"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-vectors-stp-legacy",
                  "name": "Scalar triple product (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Scalar triple product of vectors"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            },
            {
              "id": "12-3d-geometry",
              "number": 11,
              "ncert_chapter_no": 11,
              "name": "Three-dimensional Geometry",
              "name_hi": "त्रि-विमीय ज्यामिति",
              "db_chapter": "THREE DIMENSIONAL GEOMETRY",
              "aliases": [
                "Three-dimensional Geometry",
                "Three Dimensional Geometry",
                "THREE DIMENSIONAL GEOMETRY",
                "3D Geometry",
                "त्रि-विमीय ज्यामिति"
              ],
              "legacy_ids": [
                "Three Dimensional Geometry",
                "THREE DIMENSIONAL GEOMETRY"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-3d-lines",
                  "name": "Direction cosines/ratios and equations, angle & shortest distance of lines",
                  "ncert_section": "11.2-11.5",
                  "subtopics": [
                    "Direction cosines and direction ratios of a line joining two points",
                    "Cartesian equation and vector equation of a line in space",
                    "Angle between two lines",
                    "Skew lines and shortest distance between two lines (skew and parallel)"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-3d-planes-legacy",
                  "name": "Planes and line-plane relations (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Equation of a plane, angle between two planes, distance of a point from a plane, angle between line and plane"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            }
          ]
        },
        {
          "id": "12-U5",
          "number": 5,
          "roman": "V",
          "name": "Linear Programming",
          "marks": 5,
          "chapters": [
            {
              "id": "12-linear-programming",
              "number": 12,
              "ncert_chapter_no": 12,
              "name": "Linear Programming",
              "name_hi": "रैखिक प्रोग्रामन",
              "db_chapter": "LINEAR PROGRAMMING",
              "aliases": [
                "Linear Programming",
                "Linear Programming Problem",
                "LINEAR PROGRAMMING",
                "LPP",
                "रैखिक प्रोग्रामन"
              ],
              "legacy_ids": [
                "Linear Programming",
                "LINEAR PROGRAMMING"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-lpp-graphical",
                  "name": "Graphical method of solving LPP in two variables",
                  "ncert_section": "12.2",
                  "subtopics": [
                    "Introduction and LPP terminology: constraints, objective function and optimization",
                    "Graphical method of solution for problems in two variables (up to three non-trivial constraints)",
                    "Feasible and infeasible regions (bounded or unbounded) and optimal feasible solutions"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                }
              ]
            }
          ]
        },
        {
          "id": "12-U6",
          "number": 6,
          "roman": "VI",
          "name": "Probability",
          "marks": 8,
          "chapters": [
            {
              "id": "12-probability",
              "number": 13,
              "ncert_chapter_no": 13,
              "name": "Probability",
              "name_hi": "प्रायिकता",
              "db_chapter": "PROBABILITY",
              "aliases": [
                "Probability",
                "PROBABILITY",
                "PROBABILITY_CLASS_12",
                "प्रायिकता"
              ],
              "legacy_ids": [
                "Probability",
                "PROBABILITY_CLASS_12"
              ],
              "assessment_scope": "summative",
              "has_ncert_chunks": true,
              "topics": [
                {
                  "id": "12-prob-conditional-bayes",
                  "name": "Conditional probability, multiplication theorem, independence, total probability and Bayes' theorem",
                  "ncert_section": "13.2-13.5",
                  "subtopics": [
                    "Conditional probability and properties",
                    "Multiplication theorem on probability",
                    "Independent events",
                    "Theorem of total probability and Bayes' theorem"
                  ],
                  "assessment_scope": "summative",
                  "in_cbse_syllabus": true,
                  "verified": true
                },
                {
                  "id": "12-prob-random-vars-binomial-legacy",
                  "name": "Random variables, probability distribution and Bernoulli trials (Removed)",
                  "ncert_section": null,
                  "subtopics": [
                    "Random variables and probability distribution, mean and variance",
                    "Bernoulli trials and binomial distribution"
                  ],
                  "assessment_scope": "excluded",
                  "in_cbse_syllabus": false,
                  "verified": false
                }
              ]
            }
          ]
        }
      ],
      "removed_chapters": []
    }
  }
} as const;
