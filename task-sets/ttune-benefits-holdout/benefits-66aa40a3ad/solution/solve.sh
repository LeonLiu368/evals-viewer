#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 0,
    "eligible": false
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Kiara",
      "Lucia",
      "Marcus",
      "Mateo"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 769.0
  },
  "wic": {
    "eligible_members": [
      "Mateo"
    ],
    "unknown_members": []
  }
}
EOF
