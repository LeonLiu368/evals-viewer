#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 7760.52,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Imani",
      "Luis",
      "Marcus",
      "Kiara"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 1005.0
  },
  "wic": {
    "eligible_members": [
      "Imani",
      "Luis",
      "Marcus",
      "Kiara"
    ],
    "unknown_members": []
  }
}
EOF
