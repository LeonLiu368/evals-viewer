#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 2822.37,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Jasmine",
      "Naomi",
      "Victor",
      "Zainab",
      "Andre"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 566.0
  },
  "wic": {
    "eligible_members": [
      "Andre"
    ],
    "unknown_members": []
  }
}
EOF
