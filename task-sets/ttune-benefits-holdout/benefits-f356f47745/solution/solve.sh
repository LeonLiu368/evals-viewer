#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 4439.36,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Elena",
      "Samuel",
      "Noah",
      "Grace",
      "Xavier"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 477.0
  },
  "wic": {
    "eligible_members": [
      "Elena",
      "Xavier"
    ],
    "unknown_members": []
  }
}
EOF
