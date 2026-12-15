#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 5710.96,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "David",
      "Victor",
      "James",
      "Linh",
      "Lucia"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 811.0
  },
  "wic": {
    "eligible_members": [
      "Linh",
      "Lucia"
    ],
    "unknown_members": []
  }
}
EOF
