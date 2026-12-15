#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 6941.29,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "David",
      "Olivia",
      "Kiara",
      "Miguel",
      "Tyrone",
      "Lena",
      "Luis",
      "Maria",
      "Brian",
      "Naomi",
      "Chloe"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 2093.0
  },
  "wic": {
    "eligible_members": [
      "Maria",
      "Brian",
      "Naomi",
      "Chloe"
    ],
    "unknown_members": []
  }
}
EOF
