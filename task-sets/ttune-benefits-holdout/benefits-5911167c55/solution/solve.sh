#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 0,
    "eligible": "unknown"
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Ricardo",
      "Andre",
      "Rosa"
    ],
    "unknown_members": [
      "Andres",
      "Omar"
    ]
  },
  "missing_information": [
    {
      "document": "pay_stubs",
      "member": "Andres"
    }
  ],
  "snap": {
    "eligible": "unknown",
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Andre",
      "Rosa"
    ],
    "unknown_members": []
  }
}
EOF
