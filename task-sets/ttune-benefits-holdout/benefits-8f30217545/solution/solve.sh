#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 5343.94,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Hoa",
      "Ruth",
      "Ana",
      "Tyrone"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 850.0
  },
  "wic": {
    "eligible_members": [
      "Ana",
      "Tyrone"
    ],
    "unknown_members": []
  }
}
EOF
