#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 7131.25,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Fatima",
      "Kiara",
      "Esperanza"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 740.0
  },
  "wic": {
    "eligible_members": [
      "Esperanza"
    ],
    "unknown_members": []
  }
}
EOF
