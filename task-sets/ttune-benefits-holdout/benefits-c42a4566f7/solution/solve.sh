#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 3009.38,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Wei",
      "Elena",
      "Kiara",
      "Ruth",
      "Tariq"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 1144.0
  },
  "wic": {
    "eligible_members": [
      "Tariq"
    ],
    "unknown_members": []
  }
}
EOF
