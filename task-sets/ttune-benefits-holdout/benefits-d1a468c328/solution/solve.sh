#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 5202.99,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Mariana",
      "Emily",
      "Priya"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 400.0
  },
  "wic": {
    "eligible_members": [
      "Emily",
      "Priya"
    ],
    "unknown_members": []
  }
}
EOF
