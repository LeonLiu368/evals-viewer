#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 7843.92,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Luis",
      "Hannah",
      "Daniel",
      "Fatima",
      "Nia"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 1169.0
  },
  "wic": {
    "eligible_members": [],
    "unknown_members": []
  }
}
EOF
