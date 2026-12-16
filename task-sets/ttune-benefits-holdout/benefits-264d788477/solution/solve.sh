#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 321.59,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Samuel",
      "Xavier"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 280.0
  },
  "wic": {
    "eligible_members": [],
    "unknown_members": []
  }
}
EOF
