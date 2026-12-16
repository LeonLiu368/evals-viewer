#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 5943.46,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Esperanza",
      "Jordan",
      "Andres",
      "Hoa",
      "Fatima"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 947.0
  },
  "wic": {
    "eligible_members": [
      "Fatima"
    ],
    "unknown_members": []
  }
}
EOF
