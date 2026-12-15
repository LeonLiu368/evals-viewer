#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 4308.36,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Tomas",
      "Esperanza",
      "Hector",
      "Samuel",
      "Ethan"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 605.0
  },
  "wic": {
    "eligible_members": [],
    "unknown_members": []
  }
}
EOF
