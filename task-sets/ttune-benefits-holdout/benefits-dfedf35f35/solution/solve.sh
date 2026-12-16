#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 1788.75,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Esperanza",
      "Daniel",
      "Gloria",
      "Ricardo",
      "Noah",
      "Destiny"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 184.0
  },
  "wic": {
    "eligible_members": [
      "Gloria",
      "Ricardo",
      "Noah"
    ],
    "unknown_members": []
  }
}
EOF
