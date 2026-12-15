#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 6615.12,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Jasmine",
      "Tariq",
      "Abigail",
      "Hannah"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 632.0
  },
  "wic": {
    "eligible_members": [
      "Hannah"
    ],
    "unknown_members": []
  }
}
EOF
