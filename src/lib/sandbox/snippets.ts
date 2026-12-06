export const SAMPLE_SNIPPETS = [
  {
    id: "hello",
    title: "Hello from the box",
    language: "python" as const,
    code: 'print("Shore online")\nprint(40 + 2)\n',
  },
  {
    id: "inspect",
    title: "Inspect the environment",
    language: "bash" as const,
    code: "uname -a\npython3 --version\npwd\nls -la\n",
  },
  {
    id: "numpy",
    title: "Quick numpy check",
    language: "python" as const,
    code: `import sys
try:
    import numpy as np
    print("numpy", np.__version__)
    print(np.linspace(0, 1, 5))
except ImportError:
    print("numpy not installed in this box", file=sys.stderr)
    print("tip: pip install -q numpy", file=sys.stderr)
    sys.exit(1)
`,
  },
] as const;
