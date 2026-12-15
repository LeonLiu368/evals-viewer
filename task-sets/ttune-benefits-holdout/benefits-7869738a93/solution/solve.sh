#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 7678.8,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Isabel",
      "Esperanza",
      "Hannah",
      "Noah"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 1023.0
  },
  "wic": {
    "eligible_members": [
      "Noah"
    ],
    "unknown_members": []
  }
}
EOF
