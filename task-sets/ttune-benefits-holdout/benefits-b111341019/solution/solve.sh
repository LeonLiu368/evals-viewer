#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 8060.83,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Naomi",
      "Mariana",
      "Maria",
      "Tariq",
      "Brian"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 888.0
  },
  "wic": {
    "eligible_members": [
      "Brian"
    ],
    "unknown_members": []
  }
}
EOF
