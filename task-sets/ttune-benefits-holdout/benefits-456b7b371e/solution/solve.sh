#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 1523.39,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Emily",
      "Keisha",
      "Aisha",
      "Isabel"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 376.0
  },
  "wic": {
    "eligible_members": [
      "Isabel"
    ],
    "unknown_members": []
  }
}
EOF
