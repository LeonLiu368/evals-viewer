#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 0,
    "eligible": false
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Zainab",
      "Tomas",
      "Gloria",
      "Andre",
      "Hoa",
      "Emily",
      "Kiara",
      "Leilani",
      "Nia"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": false,
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Kiara",
      "Leilani"
    ],
    "unknown_members": []
  }
}
EOF
