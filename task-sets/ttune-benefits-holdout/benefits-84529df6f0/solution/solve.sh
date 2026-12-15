#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 4906.74,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Dmitri",
      "Marcus",
      "David",
      "Victor"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 332.0
  },
  "wic": {
    "eligible_members": [
      "Victor"
    ],
    "unknown_members": []
  }
}
EOF
