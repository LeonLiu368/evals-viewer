#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 3521.98,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Zainab",
      "Chloe",
      "Brian",
      "Kevin",
      "Imani",
      "Samuel"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 1055.0
  },
  "wic": {
    "eligible_members": [
      "Imani",
      "Samuel"
    ],
    "unknown_members": []
  }
}
EOF
