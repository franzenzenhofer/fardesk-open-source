/** The command shown in the tall Bash screen fixtures. */
export const TALL_BASH_COMMAND = [
  "python3 - <<'PY'",
  ...Array.from({ length: 104 }, (_, index) => {
    const number = String(index + 1).padStart(3, "0");
    return `print("tea report line ${number}: the kettle is warm and the cups are ready")`;
  }),
  "PY",
].join("\n");
