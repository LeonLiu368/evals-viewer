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
    "eligible_members": [],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 56.0
  },
  "wic": {
    "eligible_members": [
      "Jamal",
      "Lena",
      "Gloria",
      "Imani"
    ],
    "unknown_members": []
  }
}
EOF
