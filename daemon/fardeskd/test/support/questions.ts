// AskUserQuestion tool inputs shared by the tests of the request path (describe, broker, hook reply).

/** Two questions in one request: a single choice, then one of which several options may be picked. */
export const TWO_QUESTIONS_INPUT = {
  questions: [
    { question: "Tea or coffee?", options: [{ label: "Tea" }, { label: "Coffee" }] },
    { question: "Which extras?", options: [{ label: "Milk" }, { label: "Sugar" }], multiSelect: true },
  ],
};

export const TEA_PREVIEW = "Tea\n  - leaves\n  - hot water\n  - 3 minutes";

/** Like the request above, but one option of the single choice carries a multi-line preview. */
export const PREVIEW_QUESTIONS_INPUT = {
  questions: [
    {
      question: "How should the drink be made?",
      header: "Drink",
      options: [{ label: "Tea", description: "A proper cuppa.", preview: TEA_PREVIEW }, { label: "Coffee", description: "Strong." }],
      multiSelect: false,
    },
    { question: "Which extras?", header: "Extras", options: [{ label: "Milk" }, { label: "Sugar" }], multiSelect: true },
  ],
};
