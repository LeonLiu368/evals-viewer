#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 3494.18,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Chloe",
      "Samuel",
      "Wei"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 224.0
  },
  "wic": {
    "eligible_members": [
      "Samuel",
      "Wei"
    ],
    "unknown_members": []
  }
}
EOF
