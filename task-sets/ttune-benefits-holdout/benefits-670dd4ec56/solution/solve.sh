#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 4828.81,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Lucia",
      "Imani",
      "Ricardo"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": false,
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [],
    "unknown_members": []
  }
}
EOF
