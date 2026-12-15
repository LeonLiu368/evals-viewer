#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 3762.49,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Lena",
      "Tomas",
      "Samuel",
      "Linh"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 666.0
  },
  "wic": {
    "eligible_members": [
      "Samuel",
      "Linh"
    ],
    "unknown_members": []
  }
}
EOF
