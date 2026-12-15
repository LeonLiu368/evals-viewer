#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 2996.33,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Malik",
      "Hannah",
      "Mohammed"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 476.0
  },
  "wic": {
    "eligible_members": [
      "Mohammed"
    ],
    "unknown_members": []
  }
}
EOF
