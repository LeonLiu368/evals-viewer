#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 4141.15,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Maria",
      "Hoa",
      "Kevin",
      "Tyrone",
      "Ahmed"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": false,
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Kevin",
      "Tyrone",
      "Ahmed"
    ],
    "unknown_members": []
  }
}
EOF
