#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 7510.33,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "James",
      "Tariq",
      "Maria",
      "Grace"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 1217.0
  },
  "wic": {
    "eligible_members": [
      "James",
      "Tariq",
      "Maria",
      "Grace"
    ],
    "unknown_members": []
  }
}
EOF
