#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 3711.95,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Abigail",
      "Lucia",
      "Linh",
      "Destiny"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 268.0
  },
  "wic": {
    "eligible_members": [
      "Lucia",
      "Linh",
      "Destiny"
    ],
    "unknown_members": []
  }
}
EOF
