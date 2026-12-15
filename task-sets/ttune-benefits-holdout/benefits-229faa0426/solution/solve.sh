#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 2943.25,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Tariq",
      "Leilani",
      "Wei"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 276.0
  },
  "wic": {
    "eligible_members": [
      "Tariq",
      "Leilani",
      "Wei"
    ],
    "unknown_members": []
  }
}
EOF
